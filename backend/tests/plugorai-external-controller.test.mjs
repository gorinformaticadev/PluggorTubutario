import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PlugorAiExternalController } from '../dist/agents/plugorai-external.controller.js';

test('external API rejects missing bearer credential before querying persistence', async () => {
  const controller = new PlugorAiExternalController({}, {}, {}, {});
  await assert.rejects(() => controller.chat('tributai', { question: 'Teste' }, ''), (err) => err.status === 401);
});

test('external API rejects malformed tokens', async () => {
  const controller = new PlugorAiExternalController({}, {}, {}, {});
  await assert.rejects(() => controller.chat('tributai', { question: 'Teste' }, 'Bearer wrong'), (err) => err.status === 401);
});
