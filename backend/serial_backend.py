from typing import Protocol

import serial
from serial.tools import list_ports

from .schemas import PortIdentity


class SerialPort(Protocol):
    def read(self, size: int) -> bytes: ...

    def write(self, data: bytes) -> int: ...

    def flush(self) -> None: ...

    def close(self) -> None: ...


class SerialBackend(Protocol):
    def list_ports(self) -> list[PortIdentity]: ...

    def open(self, path: str) -> SerialPort: ...


class PySerialBackend:
    def list_ports(self) -> list[PortIdentity]:
        return [
            PortIdentity(
                path=item.device,
                vid=item.vid,
                pid=item.pid,
                serial_number=item.serial_number,
                location=item.location,
                manufacturer=item.manufacturer,
                product=item.product,
                description=item.description or "",
            )
            for item in list_ports.comports()
        ]

    def open(self, path: str) -> SerialPort:
        return serial.Serial(
            path,
            baudrate=921600,
            bytesize=serial.EIGHTBITS,
            parity=serial.PARITY_NONE,
            stopbits=serial.STOPBITS_ONE,
            timeout=0.02,
            write_timeout=1.0,
        )
