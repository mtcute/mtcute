import { createStub, StubMemoryTelegramStorage, StubTelegramClient } from '@mtcute/test'
import Long from 'long'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toggleChannelIdMark } from '../../../utils/peer-utils.js'

describe('PeersService', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('should cache a user and a channel with the same bare ID separately', async () => {
    const client = new StubTelegramClient()
    await client.prepare()

    const { peers } = client.storage
    await peers.store(createStub('user', { id: 1, accessHash: Long.fromInt(123) }))
    await peers.store(createStub('channel', { id: 1, accessHash: Long.fromInt(456) }))

    expect(await peers.getById(1)).toMatchObject({ _: 'inputPeerUser', userId: 1 })
    expect(await peers.getById(toggleChannelIdMark(1))).toMatchObject({ _: 'inputPeerChannel', channelId: 1 })

    await client.destroy()
  })

  it('should keep flushing pending writes after the first flush', async () => {
    const storage = new StubMemoryTelegramStorage()
    const storeSpy = vi.spyOn(storage.peers, 'store')

    const client = new StubTelegramClient({ storage })
    await client.prepare()

    const user = createStub('user', { id: 1, accessHash: Long.fromInt(123) })

    await client.storage.peers.updatePeersFrom([user])
    expect(storeSpy).toHaveBeenCalledTimes(1)

    await client.storage.peers.updatePeersFrom([user])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(storeSpy).toHaveBeenCalledTimes(2)

    await client.storage.peers.updatePeersFrom([user])
    await vi.advanceTimersByTimeAsync(30_000)
    expect(storeSpy).toHaveBeenCalledTimes(3)

    await client.destroy()
  })
})
