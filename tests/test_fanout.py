import asyncio

import pytest

from backend.fanout import BinaryFanout


async def test_slow_subscriber_keeps_only_newest_pending_messages() -> None:
    loop = asyncio.get_running_loop()
    fanout = BinaryFanout(loop=loop, queue_size=2)
    async with fanout.subscribe() as queue:
        fanout.publish_from_thread(b"one")
        fanout.publish_from_thread(b"two")
        fanout.publish_from_thread(b"three")
        await asyncio.sleep(0)
        assert await queue.get() == b"two"
        assert await queue.get() == b"three"
        assert fanout.dropped_messages == 1


@pytest.mark.parametrize("queue_size", [0, -1])
def test_queue_size_must_be_positive(queue_size: int) -> None:
    loop = asyncio.new_event_loop()
    try:
        with pytest.raises(ValueError, match="queue_size must be positive"):
            BinaryFanout(loop=loop, queue_size=queue_size)
    finally:
        loop.close()
