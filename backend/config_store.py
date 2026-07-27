import os
from pathlib import Path

from .schemas import DeviceMapping, HostConfig


class ConfigStore:
    def __init__(self, path: Path) -> None:
        self.path = path

    def load(self) -> HostConfig:
        if not self.path.exists():
            return HostConfig(mapping=DeviceMapping(left=None, right=None))
        return HostConfig.model_validate_json(self.path.read_text(encoding="utf-8"))

    def save(self, config: HostConfig) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(self.path.suffix + ".tmp")
        temporary.write_text(config.model_dump_json(indent=2) + "\n", encoding="utf-8")
        os.replace(temporary, self.path)
