import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScopedAgentConversations } from '../dist/agents/scoped-agent-conversations.js';
import { NotFoundException } from '@nestjs/common';

function createStore() {
  const conversations = new Map();
  const messages = new Map();
  let nextId = 0;
  const conversation = {
    async create({ data }) {
      const row = { messageCount: 0, id: `conversation-${++nextId}`, ...data, createdAt: new Date(), updatedAt: new Date() };
      conversations.set(row.id, row);
      return row;
    },
    async findFirst({ where }) {
      const row = conversations.get(where.id);
      return row && Object.entries(where).every(([key, value]) => row[key] === value) ? row : null;
    },
    async findMany({ where, orderBy, take }) {
      return [...conversations.values()]
        .filter((row) => Object.entries(where).every(([key, value]) => row[key] === value))
        .sort((a, b) => orderBy.updatedAt === 'desc' ? b.updatedAt - a.updatedAt : a.updatedAt - b.updatedAt)
        .slice(0, take);
    },
    async update({ where, data }) {
      const row = conversations.get(where.id);
      if (!row) throw new Error('Missing conversation');
      for (const [key, value] of Object.entries(data)) {
        if (value && typeof value === 'object' && 'increment' in value) row[key] += value.increment;
        else row[key] = value;
      }
      return data.messageCount ? { ...row, messageCount: row.messageCount } : row;
    },
    async deleteMany({ where }) {
      const row = conversations.get(where.id);
      if (!row || !Object.entries(where).every(([key, value]) => row[key] === value)) return { count: 0 };
      conversations.delete(row.id);
      messages.delete(row.id);
      return { count: 1 };
    },
  };
  const message = {
    async create({ data }) {
      const row = { ...data, id: `message-${++nextId}`, createdAt: new Date() };
      const list = messages.get(row.conversationId) ?? [];
      list.push(row);
      messages.set(row.conversationId, list);
      return row;
    },
    async findMany({ where, orderBy, take }) {
      const list = [...(messages.get(where.conversationId) ?? [])]
        .sort((a, b) => orderBy.position === 'desc' ? b.position - a.position : a.position - b.position);
      return take ? list.slice(0, take) : list;
    },
  };
  const prisma = {
    plugorAgentConversation: conversation,
    plugorAgentMessage: message,
    async $transaction(callback) {
      return callback({ plugorAgentConversation: conversation, plugorAgentMessage: message });
    },
  };
  return { service: new ScopedAgentConversations(prisma), conversations, messages };
}

test('conversation history is masked, scoped by principal and agent, and deletable by owner', async () => {
  const { service, conversations, messages } = createStore();
  const scope = { principalType: 'user', principalId: 'user-a', orgId: 'org-a', agentId: 'tributai' };
  const first = await service.open(scope, undefined, 'Pergunta mascarada');
  await service.addUserMessage(first.id, 'Pergunta mascarada');
  await service.addAnswer(first.id, {
    status: 'answered',
    answer: 'Resposta citada [1].',
    sources: [{ id: '1', title: 'Manual', url: null }],
  });

  const reopened = await service.open(scope, first.id, 'Outra pergunta');
  assert.deepEqual(reopened.history.map((turn) => turn.role), ['user', 'assistant']);
  assert.equal(reopened.history[0].content, 'Pergunta mascarada');
  assert.equal((await service.read(scope, first.id)).messages[1].sources[0].title, 'Manual');
  await assert.rejects(
    () => service.open({ ...scope, principalId: 'user-b' }, first.id, 'Outra pergunta'),
    NotFoundException,
  );
  assert.equal(await service.delete({ ...scope, agentId: 'other-agent' }, first.id), false);
  assert.equal(await service.delete(scope, first.id), true);
  assert.equal(conversations.size, 0);
  assert.equal(messages.size, 0);
});

test('application conversations never bind to a user identity', async () => {
  const { service, conversations } = createStore();
  const scope = { principalType: 'application', principalId: 'app-a', orgId: 'org-a', agentId: 'tributai' };
  const conversation = await service.open(scope, undefined, 'Question');
  assert.equal(conversations.get(conversation.id).userId, null);
});
