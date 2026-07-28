import queue
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Callable

import pytest

from backend.config_store import ConfigStore
from backend.schemas import DeviceMapping, HostConfig, PortIdentity
from backend.serial_backend import PySerialBackend
from backend.serial_manager import SerialManager, ZERO_CALIBRATION_COMMAND


class FakePort:
    def __init__(self, chunks: list[bytes]) -> None:
        self.chunks: queue.Queue[bytes] = queue.Queue()
        for chunk in chunks:
            self.chunks.put(chunk)
        self.writes: list[bytes] = []
        self.closed = False

    def read(self, size: int) -> bytes:
        try:
            return self.chunks.get(timeout=0.01)
        except queue.Empty:
            return b""

    def write(self, data: bytes) -> int:
        self.writes.append(data)
        return len(data)

    def flush(self) -> None:
        return None

    def close(self) -> None:
        self.closed = True


class CoordinatedPort(FakePort):
    def __init__(self, chunk: bytes, after_close: Callable[[], None] | None = None) -> None:
        super().__init__([])
        self.chunk = chunk
        self.read_started = threading.Event()
        self.release_read = threading.Event()
        self.after_close = after_close

    def read(self, size: int) -> bytes:
        self.read_started.set()
        self.release_read.wait(timeout=1)
        if self.after_close is not None:
            self.after_close()
        return self.chunk

    def close(self) -> None:
        super().close()
        self.release_read.set()


class FakeBackend:
    def __init__(self, ports: list[PortIdentity], opened: dict[str, FakePort | Exception]) -> None:
        self.ports = ports
        self.opened = opened

    def list_ports(self) -> list[PortIdentity]:
        return self.ports

    def open(self, path: str) -> FakePort:
        result = self.opened[path]
        if isinstance(result, Exception):
            raise result
        return result


class FakeClock:
    def __init__(self, value: float) -> None:
        self.value = value

    def __call__(self) -> float:
        return self.value


def port(path: str, location: str, *, serial_number: str | None = None) -> PortIdentity:
    return PortIdentity(
        path=path,
        vid=0x1A86,
        pid=0x7523,
        serial_number=serial_number,
        location=location,
        description="CH340",
    )


def wait_until(predicate: Callable[[], bool], timeout: float = 0.5) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.01)
    raise AssertionError("condition did not become true")


@pytest.fixture(autouse=True)
def no_glove_threads_leak() -> None:
    existing = {thread.ident for thread in threading.enumerate() if thread.name.startswith("glove-")}
    yield
    wait_until(
        lambda: not [
            thread
            for thread in threading.enumerate()
            if thread.name.startswith("glove-") and thread.ident not in existing
        ]
    )


def test_pyserial_backend_lists_port_identity_and_opens_with_glove_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    raw = SimpleNamespace(
        device="COM7",
        vid=0x1A86,
        pid=0x7523,
        serial_number="serial-1",
        location="2-1",
        manufacturer="wch.cn",
        product="USB Serial",
        description=None,
    )
    opened = object()
    serial_calls: list[tuple[tuple[object, ...], dict[str, object]]] = []

    monkeypatch.setattr("backend.serial_backend.list_ports.comports", lambda: [raw])

    def fake_serial(*args: object, **kwargs: object) -> object:
        serial_calls.append((args, kwargs))
        return opened

    monkeypatch.setattr("backend.serial_backend.serial.Serial", fake_serial)
    backend = PySerialBackend()

    assert backend.list_ports() == [
        PortIdentity(
            path="COM7",
            vid=0x1A86,
            pid=0x7523,
            serial_number="serial-1",
            location="2-1",
            manufacturer="wch.cn",
            product="USB Serial",
            description="",
        )
    ]
    assert backend.open("COM7") is opened
    assert serial_calls == [
        (
            ("COM7",),
            {
                "baudrate": 921600,
                "bytesize": 8,
                "parity": "N",
                "stopbits": 1,
                "timeout": 0.02,
                "write_timeout": 1.0,
            },
        )
    ]


def test_reader_resolves_changed_path_by_usb_location_and_prefixes_left(tmp_path: Path) -> None:
    saved = port("/dev/ttyUSB0", "1-2")
    current = port("/dev/ttyUSB4", "1-2")
    fake_port = FakePort([b"abc"])
    backend = FakeBackend([current], {current.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=saved, right=None)))
    published: list[bytes] = []
    manager = SerialManager(backend=backend, config_store=store, publish=published.append, retry_seconds=0.01)
    try:
        manager.start()
        wait_until(lambda: published == [b"\x01abc"])
        assert manager.devices().hands["right"].state == "unmapped"
    finally:
        manager.stop()


def test_reader_prefers_serial_number_when_location_and_path_change(tmp_path: Path) -> None:
    saved = port("COM7", "2-1", serial_number="serial-1")
    current = port("COM19", "7-4", serial_number="serial-1")
    fake_port = FakePort([b"right"])
    backend = FakeBackend([current], {current.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=None, right=saved)))
    published: list[bytes] = []
    manager = SerialManager(backend=backend, config_store=store, publish=published.append, retry_seconds=0.01)
    try:
        manager.start()
        wait_until(lambda: published == [b"\x00right"])
        assert manager.devices().hands["right"].active_path == "COM19"
    finally:
        manager.stop()


def test_resolve_uses_only_a_unique_serial_match() -> None:
    saved = port("COM7", "2-1", serial_number="duplicate")
    current = [
        port("COM19", "7-4", serial_number="duplicate"),
        port("COM20", "8-5", serial_number="duplicate"),
    ]

    assert SerialManager._resolve(saved, current) is None


def test_resolve_falls_back_to_unique_location_when_serial_is_duplicated() -> None:
    saved = port("COM7", "2-1", serial_number="duplicate")
    expected = port("COM19", "2-1", serial_number="duplicate")
    current = [
        expected,
        port("COM20", "8-5", serial_number="duplicate"),
    ]

    assert SerialManager._resolve(saved, current) == expected


def test_resolve_does_not_reuse_path_when_stable_usb_identity_conflicts() -> None:
    saved = PortIdentity(
        path="COM7",
        vid=0x1A86,
        pid=0x7523,
        description="Saved USB serial device",
    )
    replacement = PortIdentity(
        path="COM7",
        vid=0x1234,
        pid=0x5678,
        description="Other serial device",
    )

    assert SerialManager._resolve(saved, [replacement]) is None


def test_resolve_allows_path_fallback_for_path_only_selector() -> None:
    saved = PortIdentity(path="COM7", description="Legacy serial device")
    replacement = port("COM7", "9-9", serial_number="replacement-device")

    assert SerialManager._resolve(saved, [replacement]) == replacement


def test_two_hands_resolving_to_same_path_reports_collision(tmp_path: Path) -> None:
    left_saved = port("COM7", "2-1", serial_number="shared")
    right_saved = port("COM8", "2-2", serial_number="shared")
    current = port("COM19", "7-4", serial_number="shared")
    fake_port = FakePort([])
    backend = FakeBackend([current], {current.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left_saved, right=right_saved)))
    manager = SerialManager(
        backend=backend,
        config_store=store,
        publish=lambda _: None,
        retry_seconds=0.01,
    )
    try:
        manager.start()
        wait_until(
            lambda: any(
                state.error and "already assigned" in state.error
                for state in manager.devices().hands.values()
            )
        )
        states = manager.devices().hands
        assert sum(state.state == "online" for state in states.values()) == 1
        assert sum(state.state == "error" for state in states.values()) == 1
        assert sum(state.active_path == current.path for state in states.values()) == 1
    finally:
        manager.stop()


def test_zero_calibration_reports_each_mapped_hand(tmp_path: Path) -> None:
    left = port("COM7", "2-1")
    right = port("COM8", "2-2")
    left_port = FakePort([])
    right_port = FakePort([])
    backend = FakeBackend([left, right], {left.path: left_port, right.path: right_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left, right=right)))
    manager = SerialManager(backend=backend, config_store=store, publish=lambda _: None, retry_seconds=0.01)
    try:
        manager.start()
        wait_until(lambda: all(state.state == "online" for state in manager.devices().hands.values()))
        result = manager.calibrate_zero()
        assert result == {"left": {"ok": True, "bytes": 12}, "right": {"ok": True, "bytes": 12}}
        assert left_port.writes == [ZERO_CALIBRATION_COMMAND]
        assert right_port.writes == [ZERO_CALIBRATION_COMMAND]
    finally:
        manager.stop()


def test_byte_rate_excludes_chunks_older_than_one_second(tmp_path: Path) -> None:
    left = port("COM7", "2-1")
    fake_port = FakePort([])
    backend = FakeBackend([left], {left.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left, right=None)))
    clock = FakeClock(0.0)
    manager = SerialManager(
        backend=backend,
        config_store=store,
        publish=lambda _: None,
        retry_seconds=0.01,
        clock=clock,
    )
    try:
        manager.start()
        wait_until(lambda: manager.devices().hands["left"].state == "online")
        fake_port.chunks.put(b"a" * 40)
        wait_until(lambda: manager.devices().hands["left"].bytes_per_second == 40.0)

        clock.value = 10.0
        fake_port.chunks.put(b"b" * 60)
        wait_until(lambda: manager.devices().hands["left"].bytes_per_second == 60.0)
    finally:
        manager.stop()


def test_byte_rate_becomes_zero_after_one_second_without_data(tmp_path: Path) -> None:
    left = port("COM7", "2-1")
    fake_port = FakePort([])
    backend = FakeBackend([left], {left.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left, right=None)))
    clock = FakeClock(0.0)
    manager = SerialManager(
        backend=backend,
        config_store=store,
        publish=lambda _: None,
        retry_seconds=0.01,
        clock=clock,
    )
    try:
        manager.start()
        wait_until(lambda: manager.devices().hands["left"].state == "online")
        fake_port.chunks.put(b"a" * 40)
        wait_until(lambda: manager.devices().hands["left"].bytes_per_second == 40.0)

        clock.value = 1.01
        assert manager.devices().hands["left"].bytes_per_second == 0.0
    finally:
        manager.stop()


def test_one_hand_open_failure_does_not_interrupt_other_hand(tmp_path: Path) -> None:
    left = port("COM7", "2-1")
    right = port("COM8", "2-2")
    right_port = FakePort([b"data"])
    backend = FakeBackend([left, right], {left.path: OSError("left unavailable"), right.path: right_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left, right=right)))
    published: list[bytes] = []
    manager = SerialManager(backend=backend, config_store=store, publish=published.append, retry_seconds=0.01)
    try:
        manager.start()
        wait_until(lambda: published == [b"\x00data"])
        wait_until(lambda: manager.devices().hands["left"].reconnect_count > 0)
        assert manager.devices().hands["right"].state == "online"
    finally:
        manager.stop()


def test_update_mapping_drops_chunk_from_replaced_reader(tmp_path: Path) -> None:
    old_identity = port("COM7", "2-1")
    new_identity = port("COM9", "2-3")
    old_port = CoordinatedPort(b"stale")
    new_port = FakePort([b"fresh"])
    backend = FakeBackend(
        [old_identity, new_identity],
        {old_identity.path: old_port, new_identity.path: new_port},
    )
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=old_identity, right=None)))
    published: list[bytes] = []
    manager = SerialManager(backend=backend, config_store=store, publish=published.append, retry_seconds=0.01)
    try:
        manager.start()
        assert old_port.read_started.wait(timeout=0.5)
        manager.update_mapping(DeviceMapping(left=new_identity, right=None))
        wait_until(lambda: published == [b"\x01fresh"])
        assert old_port.closed
    finally:
        manager.stop()


def test_stop_joins_reader_without_holding_manager_lock(tmp_path: Path) -> None:
    left = port("COM7", "2-1")
    callback_done = threading.Event()
    fake_port = CoordinatedPort(b"")
    backend = FakeBackend([left], {left.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left, right=None)))
    manager = SerialManager(backend=backend, config_store=store, publish=lambda _: None, retry_seconds=0.01)

    def inspect_devices_after_close() -> None:
        manager.devices()
        callback_done.set()

    fake_port.after_close = inspect_devices_after_close
    manager.start()
    assert fake_port.read_started.wait(timeout=0.5)

    stopper = threading.Thread(target=manager.stop)
    stopper.start()
    stopper.join(timeout=0.5)

    assert not stopper.is_alive()
    assert callback_done.is_set()


def test_later_lifecycle_call_waits_for_existing_hand_retirement(tmp_path: Path) -> None:
    old_identity = port("COM7", "2-1")
    new_identity = port("COM9", "2-3")
    old_port = FakePort([b"first", b"stale"])
    new_port = FakePort([])
    backend = FakeBackend(
        [old_identity, new_identity],
        {old_identity.path: old_port, new_identity.path: new_port},
    )
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=old_identity, right=None)))
    callback_entered = threading.Event()
    release_callback = threading.Event()
    second_completed = threading.Event()
    published: list[bytes] = []

    def publish(message: bytes) -> None:
        published.append(message)
        callback_entered.set()
        assert release_callback.wait(timeout=1)

    manager = SerialManager(backend=backend, config_store=store, publish=publish, retry_seconds=0.01)
    manager.start()
    assert callback_entered.wait(timeout=0.5)

    first = threading.Thread(target=manager.stop, daemon=True)
    first.start()
    wait_until(lambda: old_port.closed)

    def update_mapping() -> None:
        manager.update_mapping(DeviceMapping(left=new_identity, right=None))
        second_completed.set()

    second = threading.Thread(target=update_mapping, daemon=True)
    second.start()
    wait_until(lambda: manager.devices().mapping.left == new_identity)
    try:
        assert not second_completed.wait(timeout=0.05)
    finally:
        release_callback.set()
        first.join(timeout=0.5)
        second.join(timeout=0.5)

    assert not first.is_alive()
    assert not second.is_alive()
    assert second_completed.is_set()
    assert published == [b"\x01first"]
    manager.stop()


def test_callback_skips_own_retirement_but_waits_for_other_hand(tmp_path: Path) -> None:
    left_identity = port("COM7", "2-1")
    right_identity = port("COM8", "2-2")
    left_port = FakePort([b"left-first", b"left-stale"])
    right_port = FakePort([b"right-first", b"right-stale"])
    backend = FakeBackend(
        [left_identity, right_identity],
        {left_identity.path: left_port, right_identity.path: right_port},
    )
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left_identity, right=right_identity)))
    left_callback_entered = threading.Event()
    right_callback_entered = threading.Event()
    allow_left_reentry = threading.Event()
    release_right_callback = threading.Event()
    left_stop_completed = threading.Event()
    published: list[bytes] = []
    manager: SerialManager

    def publish(message: bytes) -> None:
        published.append(message)
        if message == b"\x01left-first":
            left_callback_entered.set()
            assert allow_left_reentry.wait(timeout=1)
            manager.stop()
            left_stop_completed.set()
        elif message == b"\x00right-first":
            right_callback_entered.set()
            assert release_right_callback.wait(timeout=1)

    manager = SerialManager(backend=backend, config_store=store, publish=publish, retry_seconds=0.01)
    manager.start()
    assert left_callback_entered.wait(timeout=0.5)
    assert right_callback_entered.wait(timeout=0.5)

    allow_left_reentry.set()
    wait_until(lambda: right_port.closed)
    try:
        assert not left_stop_completed.wait(timeout=0.05)
    finally:
        release_right_callback.set()
        wait_until(left_stop_completed.is_set)
        manager.stop()

    assert sorted(published) == sorted([b"\x01left-first", b"\x00right-first"])


@pytest.mark.parametrize("callback_action", ["stop", "update_mapping"])
def test_publish_callback_can_reenter_lifecycle_during_concurrent_shutdown(
    tmp_path: Path,
    callback_action: str,
) -> None:
    old_identity = port("COM7", "2-1")
    new_identity = port("COM9", "2-3")
    old_port = FakePort([b"first", b"stale"])
    new_port = FakePort([b"fresh"])
    backend = FakeBackend(
        [old_identity, new_identity],
        {old_identity.path: old_port, new_identity.path: new_port},
    )
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=old_identity, right=None)))
    callback_entered = threading.Event()
    allow_reentry = threading.Event()
    callback_completed = threading.Event()
    published: list[bytes] = []
    manager: SerialManager

    def publish(message: bytes) -> None:
        published.append(message)
        if message != b"\x01first":
            return
        callback_entered.set()
        assert allow_reentry.wait(timeout=1)
        if callback_action == "stop":
            manager.stop()
        else:
            manager.update_mapping(DeviceMapping(left=new_identity, right=None))
        callback_completed.set()

    manager = SerialManager(backend=backend, config_store=store, publish=publish, retry_seconds=0.01)
    manager.start()
    assert callback_entered.wait(timeout=0.5)

    concurrent_action = manager.update_mapping if callback_action == "stop" else lambda _: manager.stop()
    lifecycle_thread = threading.Thread(
        target=concurrent_action,
        args=(DeviceMapping(left=new_identity, right=None),),
        daemon=True,
    )
    lifecycle_thread.start()
    wait_until(lambda: old_port.closed)
    allow_reentry.set()

    assert callback_completed.wait(timeout=0.5)
    lifecycle_thread.join(timeout=0.5)
    assert not lifecycle_thread.is_alive()
    assert published == [b"\x01first"]
    manager.stop()
