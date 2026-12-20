import { createStub } from '@mtcute/test'
import { describe, expect, it } from 'vitest'

import { Chat } from './chat.js'

describe('Chat', () => {
  describe('isInNews', () => {
    it('should be true for a channel moved to News', () => {
      expect(new Chat(createStub('channel', { inNews: true })).isInNews).toBe(true)
    })

    it('should be false for other channels', () => {
      expect(new Chat(createStub('channel')).isInNews).toBe(false)
    })

    it('should be false for basic groups', () => {
      expect(new Chat(createStub('chat')).isInNews).toBe(false)
    })
  })
})
