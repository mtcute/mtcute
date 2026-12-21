import type { tl } from '../../../tl/index.js'

import type { ITelegramClient } from '../../client.types.js'
import type { ArrayPaginated } from '../../types/index.js'
import Long from 'long'
import { assertTypeIsNot } from '../../../utils/type-assertions.js'
import { Message, PeersIndex } from '../../types/index.js'
import { makeArrayPaginated } from '../../utils/index.js'

// @exported
export interface GetFeedOffset {
  date: number
  peer: tl.TypePeer
  id: number
}

// @available=user
/**
 * Get posts from the News feed: posts of the channels you follow
 * and of the channels you moved to News, newest first.
 *
 * **Note**: Telegram returns each part of an album as a separate message,
 * use {@link Message.groupedIdUnique} to group them.
 *
 * **Note**: currently, News is only available to Premium users,
 * others will get a `PREMIUM_ACCOUNT_REQUIRED` error.
 *
 * @param params  Additional parameters
 */
export async function getFeed(
  client: ITelegramClient,
  params?: {
    /**
     * Limits the number of messages to be retrieved.
     *
     * @default  100
     */
    limit?: number

    /**
     * Offset for pagination, usually `.next` of the previous page.
     * Messages older than the message at this position are returned.
     */
    offset?: GetFeedOffset
  },
): Promise<ArrayPaginated<Message, GetFeedOffset>> {
  const { limit = 100, offset } = params ?? {}

  const res = await client.call({
    _: 'feed.getFeed',
    filterId: 0,
    offsetPosition: offset ? { _: 'feedPosition', ...offset } : undefined,
    addOffset: 0,
    limit,
    hash: Long.ZERO,
  })

  assertTypeIsNot(res, 'feed.feedMessagesNotModified')

  const peers = PeersIndex.from(res)
  const msgs = res.messages.filter(msg => msg._ !== 'messageEmpty').map(msg => new Message(msg, peers))

  const last = msgs[msgs.length - 1]
  let next: GetFeedOffset | undefined

  if (res.messages.length) {
    // same as official clients: prefer the position suggested by the server,
    // unless it is not older than the oldest returned message
    const min = res.minPosition
    if (min && min.date < (last?.raw.date ?? offset?.date ?? Infinity)) {
      next = { date: min.date, peer: min.peer, id: min.id }
    } else if (last) {
      next = { date: last.raw.date, peer: last.raw.peerId, id: last.id }
    }
  }

  return makeArrayPaginated(msgs, msgs.length, next)
}
