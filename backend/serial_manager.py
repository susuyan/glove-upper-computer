from __future__ import annotations

import threading
from collections import deque
from dataclasses import dataclass, field
from time import monotonic, time_ns
from typing import Callable, Iterable

from .config_store import ConfigStore
from .schemas import DeviceMapping, DevicesResponse, Hand, HandRuntimeState, HostConfig, PortIdentity
from .serial_backend import SerialBackend, SerialPort


HAND_PREFIX: dict[Hand, bytes] = {"right": b"\x00", "left": b"\x01"}
ZERO_CALIBRATION_COMMAND = bytes.fromhex("3C 3C 07 00 02 00 01 02 80 51 3E 3E")

HANDS: tuple[Hand, Hand] = ("left", "right")


@dataclass
class Worker:
    thread: threading.Thread
    stop: threading.Event
    publish_lock: threading.RLock = field(default_factory=threading.RLock)


@dataclass
class Retirement:
    worker: Worker | None
    completion: threading.Event = field(default_factory=threading.Event)


class SerialManager:
    def __init__(
        self,
        *,
        backend: SerialBackend,
        config_store: ConfigStore,
        publish: Callable[[bytes], None],
        retry_seconds: float = 2.0,
        clock: Callable[[], float] = monotonic,
    ) -> None:
        self.backend = backend
        self.config_store = config_store
        self.publish = publish
        self.retry_seconds = retry_seconds
        self.clock = clock
        self._lock = threading.RLock()
        self._lifecycle_lock = threading.Lock()
        self._config = config_store.load()
        self._running = False
        self._workers: dict[Hand, Worker] = {}
        self._ports: dict[Hand, SerialPort] = {}
        self._retirements: dict[Hand, Retirement] = {}
        self._rate_windows: dict[Hand, deque[tuple[float, int]]] = {}
        self._states: dict[Hand, HandRuntimeState] = {
            hand: HandRuntimeState(
                hand=hand,
                state="unmapped" if getattr(self._config.mapping, hand) is None else "disconnected",
            )
            for hand in HANDS
        }

    def start(self) -> None:
        with self._lifecycle_lock:
            with self._lock:
                self._running = True
                workers = self._prepare_workers_locked(HANDS)
                pending = self._pending_retirements_locked(HANDS)
            self._start_workers(workers)
        self._wait_for_retirements(pending)

    def stop(self) -> None:
        with self._lifecycle_lock:
            with self._lock:
                self._running = False
                workers = self._detach_workers_locked(HANDS)
                pending = self._pending_retirements_locked(HANDS)
        self._retire_workers(workers)
        self._wait_for_retirements(pending)

    def update_mapping(self, mapping: DeviceMapping) -> None:
        with self._lifecycle_lock:
            config = HostConfig(mapping=mapping)
            self.config_store.save(config)
            with self._lock:
                previous = self._config.mapping
                changed = tuple(hand for hand in HANDS if getattr(previous, hand) != getattr(mapping, hand))
                self._config = config
                workers = self._detach_workers_locked(changed)
                replacements = self._prepare_workers_locked(changed) if self._running else []
                pending = self._pending_retirements_locked(HANDS)
            self._start_workers(replacements)
        self._retire_workers(workers)
        self._wait_for_retirements(pending)

    def devices(self) -> DevicesResponse:
        ports = self.backend.list_ports()
        with self._lock:
            now = self.clock()
            hands: dict[Hand, HandRuntimeState] = {}
            for hand, state in self._states.items():
                if state.state == "online":
                    byte_rate = self._byte_rate_locked(hand, now)
                    state = state.model_copy(update={"bytes_per_second": byte_rate})
                    self._states[hand] = state
                hands[hand] = state.model_copy(deep=True)
            return DevicesResponse(
                ports=ports,
                mapping=self._config.mapping.model_copy(deep=True),
                hands=hands,
            )

    def calibrate_zero(self) -> dict[Hand, dict[str, object]]:
        results: dict[Hand, dict[str, object]] = {}
        for hand in HANDS:
            with self._lock:
                selected = getattr(self._config.mapping, hand)
                port = self._ports.get(hand)
                if selected is None:
                    continue
                if port is None:
                    results[hand] = {"ok": False, "error": "serial port not connected"}
                    continue
                try:
                    written = port.write(ZERO_CALIBRATION_COMMAND)
                    port.flush()
                    results[hand] = {"ok": written == len(ZERO_CALIBRATION_COMMAND), "bytes": written}
                except Exception as error:
                    results[hand] = {"ok": False, "error": str(error)}
        return results

    def _prepare_workers_locked(self, hands: Iterable[Hand]) -> list[Worker]:
        workers: list[Worker] = []
        for hand in hands:
            if hand in self._workers or hand in self._retirements:
                continue
            selected = getattr(self._config.mapping, hand)
            if selected is None:
                self._states[hand] = HandRuntimeState(hand=hand, state="unmapped")
                continue
            stop = threading.Event()
            worker = Worker(
                thread=threading.Thread(
                    target=self._run_hand,
                    args=(hand, stop),
                    daemon=True,
                    name=f"glove-{hand}",
                ),
                stop=stop,
            )
            self._workers[hand] = worker
            self._states[hand] = HandRuntimeState(hand=hand, state="connecting")
            workers.append(worker)
        return workers

    @staticmethod
    def _start_workers(workers: Iterable[Worker]) -> None:
        for worker in workers:
            worker.thread.start()

    def _detach_workers_locked(
        self,
        hands: Iterable[Hand],
    ) -> list[tuple[Hand, Retirement, SerialPort | None]]:
        detached: list[tuple[Hand, Retirement, SerialPort | None]] = []
        for hand in hands:
            worker = self._workers.pop(hand, None)
            port = self._ports.pop(hand, None)
            self._rate_windows.pop(hand, None)
            if worker is not None:
                worker.stop.set()
            if worker is not None or port is not None:
                retirement = Retirement(worker=worker)
                self._retirements[hand] = retirement
                detached.append((hand, retirement, port))
            selected = getattr(self._config.mapping, hand)
            self._states[hand] = HandRuntimeState(
                hand=hand,
                state="unmapped" if selected is None else "disconnected",
            )
        return detached

    def _retire_workers(
        self,
        workers: Iterable[tuple[Hand, Retirement, SerialPort | None]],
    ) -> None:
        for hand, retirement, port in workers:
            threading.Thread(
                target=self._complete_retirement,
                args=(hand, retirement, port),
                daemon=True,
                name=f"serial-retirement-{hand}",
            ).start()

    def _complete_retirement(
        self,
        hand: Hand,
        retirement: Retirement,
        port: SerialPort | None,
    ) -> None:
        if port is not None:
            self._close_port(port)
        worker = retirement.worker
        if worker is not None:
            with worker.publish_lock:
                pass
            if worker.thread is not threading.current_thread():
                worker.thread.join(timeout=2)
        try:
            with self._lifecycle_lock:
                with self._lock:
                    if self._retirements.get(hand) is retirement:
                        self._retirements.pop(hand)
                    replacements = self._prepare_workers_locked((hand,)) if self._running else []
                self._start_workers(replacements)
        finally:
            retirement.completion.set()

    def _pending_retirements_locked(self, hands: Iterable[Hand]) -> list[Retirement]:
        return [
            retirement
            for hand in hands
            if (retirement := self._retirements.get(hand)) is not None
        ]

    @staticmethod
    def _wait_for_retirements(retirements: Iterable[Retirement]) -> None:
        current_thread = threading.current_thread()
        for retirement in retirements:
            if retirement.worker is not None and retirement.worker.thread is current_thread:
                continue
            retirement.completion.wait()

    def _run_hand(self, hand: Hand, stop: threading.Event) -> None:
        worker = self._worker_for(hand, stop)
        if worker is None:
            return
        while not stop.is_set():
            selected = self._selected_for(hand, worker)
            if selected is None:
                return
            port: SerialPort | None = None
            try:
                current = self._resolve(selected, self.backend.list_ports())
                if current is None:
                    self._set_state(
                        hand,
                        worker,
                        "disconnected",
                        error="mapped serial device is unavailable",
                    )
                    stop.wait(self.retry_seconds)
                    continue
                if not self._claim_path(hand, worker, current.path):
                    self._set_state(
                        hand,
                        worker,
                        "error",
                        error="resolved serial port is already assigned; remap devices",
                    )
                    stop.wait(self.retry_seconds)
                    continue
                port = self.backend.open(current.path)
                if not self._attach_port(hand, worker, port):
                    return
                self._set_state(hand, worker, "online", active_path=current.path, error=None)
                while not stop.is_set():
                    chunk = port.read(4096)
                    if chunk and self._publish_chunk(hand, worker, chunk):
                        self._record_bytes(hand, worker, current.path, len(chunk))
            except Exception as error:
                self._increment_reconnect(hand, worker, str(error))
            finally:
                self._release_port(hand, worker, port)
                if port is not None:
                    self._close_port(port)
            stop.wait(self.retry_seconds)

    def _worker_for(self, hand: Hand, stop: threading.Event) -> Worker | None:
        with self._lock:
            worker = self._workers.get(hand)
            return worker if worker is not None and worker.stop is stop else None

    def _selected_for(self, hand: Hand, worker: Worker) -> PortIdentity | None:
        with self._lock:
            if self._workers.get(hand) is not worker:
                return None
            return getattr(self._config.mapping, hand)

    def _attach_port(self, hand: Hand, worker: Worker, port: SerialPort) -> bool:
        with self._lock:
            if self._workers.get(hand) is not worker or worker.stop.is_set():
                return False
            self._ports[hand] = port
            return True

    def _release_port(self, hand: Hand, worker: Worker, port: SerialPort | None) -> None:
        with self._lock:
            if self._workers.get(hand) is worker and self._ports.get(hand) is port:
                self._ports.pop(hand, None)

    def _publish_chunk(self, hand: Hand, worker: Worker, chunk: bytes) -> bool:
        with worker.publish_lock:
            with self._lock:
                if self._workers.get(hand) is not worker or worker.stop.is_set():
                    return False
            self.publish(HAND_PREFIX[hand] + chunk)
            return True

    @staticmethod
    def _resolve(saved: PortIdentity, current: list[PortIdentity]) -> PortIdentity | None:
        if saved.serial_number:
            matches = [item for item in current if item.serial_number == saved.serial_number]
            if len(matches) == 1:
                return matches[0]
        if saved.location and saved.vid is not None and saved.pid is not None:
            matches = [
                item
                for item in current
                if item.location == saved.location and item.vid == saved.vid and item.pid == saved.pid
            ]
            if len(matches) == 1:
                return matches[0]
        matches = [item for item in current if item.path == saved.path]
        if len(matches) != 1 or SerialManager._identity_conflicts(saved, matches[0]):
            return None
        return matches[0]

    @staticmethod
    def _identity_conflicts(saved: PortIdentity, current: PortIdentity) -> bool:
        stable_fields = ("serial_number", "location", "vid", "pid")
        return any(
            getattr(saved, field) is not None
            and getattr(current, field) is not None
            and getattr(saved, field) != getattr(current, field)
            for field in stable_fields
        )

    def _claim_path(self, hand: Hand, worker: Worker, path: str) -> bool:
        with self._lock:
            if self._workers.get(hand) is not worker or worker.stop.is_set():
                return False
            for other_hand, state in self._states.items():
                if other_hand != hand and state.active_path == path:
                    return False
            current = self._states[hand]
            self._states[hand] = current.model_copy(
                update={"state": "connecting", "active_path": path, "error": None}
            )
            return True

    def _set_state(
        self,
        hand: Hand,
        worker: Worker,
        state: str,
        *,
        active_path: str | None = None,
        error: str | None = None,
    ) -> None:
        with self._lock:
            if self._workers.get(hand) is not worker:
                return
            current = self._states[hand]
            self._states[hand] = current.model_copy(
                update={"state": state, "active_path": active_path, "error": error}
            )

    def _record_bytes(self, hand: Hand, worker: Worker, path: str, size: int) -> None:
        with self._lock:
            if self._workers.get(hand) is not worker:
                return
            current = self._states[hand]
            now = self.clock()
            window = self._rate_windows.setdefault(hand, deque())
            window.append((now, size))
            byte_rate = self._byte_rate_locked(hand, now)
            self._states[hand] = current.model_copy(
                update={
                    "state": "online",
                    "active_path": path,
                    "bytes_per_second": byte_rate,
                    "last_byte_time_ns": time_ns(),
                    "error": None,
                }
            )

    def _byte_rate_locked(self, hand: Hand, now: float) -> float:
        window = self._rate_windows.get(hand)
        if window is None:
            return 0.0
        cutoff = now - 1.0
        while window and window[0][0] < cutoff:
            window.popleft()
        return float(sum(size for _, size in window))

    def _increment_reconnect(self, hand: Hand, worker: Worker, error: str) -> None:
        with self._lock:
            if self._workers.get(hand) is not worker:
                return
            current = self._states[hand]
            self._states[hand] = current.model_copy(
                update={
                    "state": "disconnected",
                    "active_path": None,
                    "reconnect_count": current.reconnect_count + 1,
                    "error": error,
                }
            )

    @staticmethod
    def _close_port(port: SerialPort) -> None:
        try:
            port.close()
        except Exception:
            pass
