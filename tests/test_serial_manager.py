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


def test_byte_rate_uses_a_one_second_window(tmp_path: Path) -> None:
    left = port("COM7", "2-1")
    fake_port = FakePort([b"a" * 40, b"b" * 60])
    backend = FakeBackend([left], {left.path: fake_port})
    store = ConfigStore(tmp_path / "config.json")
    store.save(HostConfig(mapping=DeviceMapping(left=left, right=None)))
    clock_values = iter([0.0, 1.0])
    manager = SerialManager(
        backend=backend,
        config_store=store,
        publish=lambda _: None,
        retry_seconds=0.01,
        clock=lambda: next(clock_values),
    )
    try:
        manager.start()
        wait_until(lambda: manager.devices().hands["left"].bytes_per_second == 100.0)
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
