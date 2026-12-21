import { createStub, StubMemoryTelegramStorage, StubTelegramClient } from '@mtcute/test'
import Long from 'long'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { longToFastString } from '../../../utils/long-utils.js'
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

  it.each(['user', 'channel'] as const)('should keep the full access hash when receiving a min %s', async (type) => {
    const storage = new StubMemoryTelegramStorage()
    const client = new StubTelegramClient({ storage })
    await client.prepare()

    const { peers } = client.storage
    const id = type === 'user' ? 1 : toggleChannelIdMark(1)
    await peers.store(createStub(type, { id: 1, accessHash: Long.fromInt(123), username: 'old' }))
    await peers.store(createStub(type, { id: 1, accessHash: Long.fromInt(456), min: true, verified: true }))
    await vi.advanceTimersByTimeAsync(30_000)

    expect(await peers.getById(id)).toMatchObject({ accessHash: Long.fromInt(123) })
    expect(await peers.getCompleteById(id)).toMatchObject({ verified: true })
    expect(await storage.peers.getById(id)).toMatchObject({
      isMin: false,
      accessHash: longToFastString(Long.fromInt(123)),
    })

    await client.destroy()
  })

  it.each(['user', 'channel'] as const)('should resolve a min %s by reference', async (type) => {
    const client = new StubTelegramClient()
    await client.prepare()

    const { peers, refMsgs } = client.storage
    const id = type === 'user' ? 1 : toggleChannelIdMark(1)
    const chatId = toggleChannelIdMark(2)
    const minPeer = createStub(type, { id: 1, accessHash: Long.fromInt(456), min: true })
    await peers.store(createStub('channel', { id: 2, accessHash: Long.fromInt(789) }))
    await refMsgs.store(id, chatId, 3)
    await peers.store(minPeer)
    await peers.store(minPeer)

    expect(await peers.getCompleteById(id)).toBeNull()
    expect(await peers.getCompleteById(id, true)).toMatchObject({ min: true })
    expect(await peers.getById(id)).toMatchObject({
      _: type === 'user' ? 'inputPeerUserFromMessage' : 'inputPeerChannelFromMessage',
      msgId: 3,
    })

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
