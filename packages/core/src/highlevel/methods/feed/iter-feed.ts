import type { ITelegramClient } from '../../client.types.js'
import type { Message } from '../../types/index.js'

import { getFeed } from './get-feed.js'

// @available=user
/**
 * Iterate over posts in the News feed, newest first.
 *
 * Iterable version of {@link getFeed}
 *
 * **Note**: Telegram rate-limits this method quite aggressively,
 * so iterating over a large part of the feed will likely result in a `FLOOD_WAIT`.
 *
 * @param params  Additional parameters
 */
export async function* iterFeed(
  client: ITelegramClient,
  params?: Parameters<typeof getFeed>[1] & {
    /**
     * Limits the number of messages to be retrieved.
     *
     * @default  `Infinity`, i.e. all messages are returned
     */
    limit?: number

    /**
     * Chunk size, which will be passed as `limit` parameter
     * for `feed.getFeed`. Usually you shouldn't care about this.
     *
     * @default  100
     */
    chunkSize?: number
  },
): AsyncIterableIterator<Message> {
  const { limit = Infinity, chunkSize = 100 } = params ?? {}

  let { offset } = params ?? {}
  let current = 0

  for (;;) {
    const res = await getFeed(client, {
      limit: Math.min(chunkSize, limit - current),
      offset,
    })

    if (!res.length) return

    for (const msg of res) {
      yield msg

      if (++current >= limit) return
    }

    if (!res.next) return
    offset = res.next
  }
}
