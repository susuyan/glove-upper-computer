import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from backend.config_store import ConfigStore
from backend.schemas import DeviceMapping, HostConfig, PortIdentity


def identity(path: str, location: str | None = None) -> PortIdentity:
    return PortIdentity(
        path=path,
        vid=0x1A86,
        pid=0x7523,
        serial_number=None,
        location=location,
        manufacturer="QinHeng Electronics",
        product="CH340",
        description="USB Serial",
    )


def test_missing_config_loads_empty_mapping(tmp_path: Path) -> None:
    store = ConfigStore(tmp_path / "config.json")
    assert store.load() == HostConfig(mapping=DeviceMapping(left=None, right=None))


def test_save_is_round_trippable_and_leaves_no_temp_file(tmp_path: Path) -> None:
    path = tmp_path / "config.json"
    store = ConfigStore(path)
    config = HostConfig(mapping=DeviceMapping(left=identity("COM7", "1-2"), right=None))
    store.save(config)
    assert store.load() == config
    assert not path.with_suffix(".json.tmp").exists()
    assert json.loads(path.read_text(encoding="utf-8"))["version"] == 1


def test_same_path_cannot_be_mapped_to_both_hands() -> None:
    port = identity("/dev/ttyUSB0")
    with pytest.raises(ValidationError):
        DeviceMapping(left=port, right=port)
