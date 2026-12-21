import type { tl } from '../../../tl/index.js'

import { createStub, StubTelegramClient } from '@mtcute/test'
import Long from 'long'
import { describe, expect, it, vi } from 'vitest'

import { iterFeed } from './iter-feed.js'

function post(id: number, date: number): tl.RawMessage {
  return createStub('message', { id, date, peerId: { _: 'peerChannel', channelId: 1 } })
}

function feed(messages: tl.TypeMessage[]): tl.feed.RawFeedMessages {
  return {
    _: 'feed.feedMessages',
    settings: { _: 'feedSettings', filterIds: [] },
    messages,
    chats: [createStub('channel', { id: 1, accessHash: Long.fromInt(1) })],
    users: [],
  }
}

describe('iterFeed', () => {
  it('should page through the feed until an empty page', async () => {
    const client = new StubTelegramClient()
    const pages = [[post(3, 3000), post(2, 2000)], [post(1, 1000)], []]
    const fn = vi.fn()
    client.respondWith('feed.getFeed', (req) => {
      fn(req)
      return feed(pages.shift()!)
    })

    const ids = []
    for await (const msg of iterFeed(client, { chunkSize: 2 })) {
      ids.push(msg.id)
    }

    expect(ids).toEqual([3, 2, 1])
    expect(fn.mock.calls.map(([req]) => req.offsetPosition)).toEqual([
      undefined,
      { _: 'feedPosition', date: 2000, peer: { _: 'peerChannel', channelId: 1 }, id: 2 },
      { _: 'feedPosition', date: 1000, peer: { _: 'peerChannel', channelId: 1 }, id: 1 },
    ])
  })

  it('should not request more than the limit', async () => {
    const client = new StubTelegramClient()
    const fn = vi.fn()
    client.respondWith('feed.getFeed', (req) => {
      fn(req)
      return feed([post(3, 3000), post(2, 2000)])
    })

    const ids = []
    for await (const msg of iterFeed(client, { limit: 2, chunkSize: 5 })) {
      ids.push(msg.id)
    }

    expect(ids).toEqual([3, 2])
    expect(fn).toHaveBeenCalledOnce()
    expect(fn.mock.calls[0][0].limit).toBe(2)
  })
})
