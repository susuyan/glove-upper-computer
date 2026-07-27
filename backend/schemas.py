from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


Hand = Literal["left", "right"]
HandState = Literal["unmapped", "connecting", "online", "disconnected", "error"]


class PortIdentity(BaseModel):
    model_config = ConfigDict(frozen=True)

    path: str = Field(min_length=1)
    vid: int | None = None
    pid: int | None = None
    serial_number: str | None = None
    location: str | None = None
    manufacturer: str | None = None
    product: str | None = None
    description: str = ""


class DeviceMapping(BaseModel):
    left: PortIdentity | None = None
    right: PortIdentity | None = None

    @model_validator(mode="after")
    def reject_duplicate_paths(self) -> "DeviceMapping":
        if self.left is not None and self.right is not None and self.left.path == self.right.path:
            raise ValueError("left and right cannot use the same serial port")
        return self


class HostConfig(BaseModel):
    version: int = 1
    mapping: DeviceMapping = DeviceMapping()


class HandRuntimeState(BaseModel):
    hand: Hand
    state: HandState
    active_path: str | None = None
    bytes_per_second: float = 0
    reconnect_count: int = 0
    last_byte_time_ns: int | None = None
    error: str | None = None


class DevicesResponse(BaseModel):
    ports: list[PortIdentity]
    mapping: DeviceMapping
    hands: dict[Hand, HandRuntimeState]
