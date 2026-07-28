import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager


class BinaryFanout:
    def __init__(self, *, loop: asyncio.AbstractEventLoop, queue_size: int = 32) -> None:
        if queue_size <= 0:
            raise ValueError("queue_size must be positive")
        self.loop = loop
        self.queue_size = queue_size
        self.subscribers: set[asyncio.Queue[bytes]] = set()
        self.dropped_messages = 0

    @asynccontextmanager
    async def subscribe(self) -> AsyncIterator[asyncio.Queue[bytes]]:
        queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=self.queue_size)
        self.subscribers.add(queue)
        try:
            yield queue
        finally:
            self.subscribers.discard(queue)

    def publish_from_thread(self, message: bytes) -> None:
        self.loop.call_soon_threadsafe(self._publish, message)

    def _publish(self, message: bytes) -> None:
        for queue in tuple(self.subscribers):
            if queue.full():
                queue.get_nowait()
                self.dropped_messages += 1
            queue.put_nowait(message)
