import type { tl } from '../../../tl/index.js'

import { createStub, StubTelegramClient } from '@mtcute/test'
import Long from 'long'
import { describe, expect, it, vi } from 'vitest'

import { getFeed } from './get-feed.js'

function channel(id: number): tl.RawChannel {
  return createStub('channel', { id, accessHash: Long.fromInt(id) })
}

function post(channelId: number, id: number, date: number): tl.RawMessage {
  return createStub('message', { id, date, peerId: { _: 'peerChannel', channelId } })
}

function feed(messages: tl.TypeMessage[]): tl.feed.RawFeedMessages {
  return {
    _: 'feed.feedMessages',
    settings: { _: 'feedSettings', filterIds: [] },
    messages,
    chats: [channel(1), channel(2)],
    users: [],
  }
}

describe('getFeed', () => {
  it('should request the newest page of the whole feed by default', async () => {
    const client = new StubTelegramClient()
    const fn = vi.fn()
    client.respondWith('feed.getFeed', (req) => {
      fn(req)
      return feed([])
    })

    await getFeed(client)

    expect(fn).toHaveBeenCalledWith(expect.objectContaining({
      filterId: 0,
      offsetPosition: undefined,
      addOffset: 0,
      limit: 100,
      hash: Long.ZERO,
    }))
  })

  it('should pass the offset as a feed position', async () => {
    const client = new StubTelegramClient()
    const fn = vi.fn()
    client.respondWith('feed.getFeed', (req) => {
      fn(req)
      return feed([])
    })

    await getFeed(client, {
      limit: 20,
      offset: { date: 1000, peer: { _: 'peerChannel', channelId: 2 }, id: 7 },
    })

    expect(fn).toHaveBeenCalledWith(expect.objectContaining({
      limit: 20,
      offsetPosition: { _: 'feedPosition', date: 1000, peer: { _: 'peerChannel', channelId: 2 }, id: 7 },
    }))
  })

  it('should return posts from different channels, with the oldest one as the next offset', async () => {
    const client = new StubTelegramClient()
    client.respondWith('feed.getFeed', () => feed([
      post(1, 10, 3000),
      { _: 'messageEmpty', id: 11 },
      post(2, 5, 2000),
    ]))

    const res = await getFeed(client)

    expect(res.map(msg => [msg.chat.id, msg.id])).toEqual([
      [-1000000000001, 10],
      [-1000000000002, 5],
    ])
    expect(res.next).toEqual({ date: 2000, peer: { _: 'peerChannel', channelId: 2 }, id: 5 })
  })

  it('should use the min position from the server as the next offset', async () => {
    const client = new StubTelegramClient()
    client.respondWith('feed.getFeed', () => ({
      ...feed([post(1, 10, 3000), post(2, 5, 2000)]),
      minPosition: { _: 'feedPosition', date: 1500, peer: { _: 'peerChannel', channelId: 1 }, id: 8 },
    }))

    const res = await getFeed(client)

    expect(res.next).toEqual({ date: 1500, peer: { _: 'peerChannel', channelId: 1 }, id: 8 })
  })

  it('should ignore a min position that is not older than the oldest message', async () => {
    const client = new StubTelegramClient()
    client.respondWith('feed.getFeed', () => ({
      ...feed([post(1, 10, 3000), post(2, 5, 2000)]),
      minPosition: { _: 'feedPosition', date: 2000, peer: { _: 'peerChannel', channelId: 1 }, id: 8 },
    }))

    const res = await getFeed(client)

    expect(res.next).toEqual({ date: 2000, peer: { _: 'peerChannel', channelId: 2 }, id: 5 })
  })

  it('should not return a next offset for an empty page', async () => {
    const client = new StubTelegramClient()
    client.respondWith('feed.getFeed', () => ({
      ...feed([]),
      minPosition: { _: 'feedPosition', date: 1500, peer: { _: 'peerChannel', channelId: 1 }, id: 8 },
    }))

    const res = await getFeed(client)

    expect(res).toHaveLength(0)
    expect(res.next).toBeUndefined()
  })
})
