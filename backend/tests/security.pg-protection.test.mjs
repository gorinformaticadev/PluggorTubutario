import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertSafeTestDatabase,
  assertSameServer,
} from '../scripts/pg-test-utils.mjs';

const BASE_ENV = {
  TRIBUTAI_PG_TEST: '1',
  NODE_ENV: 'test',
  PG_TEST_ALLOWED_HOSTS: '127.0.0.1,localhost,postgres',
};

function withEnv(overrides, fn) {
  const keys = ['TRIBUTAI_PG_TEST', 'NODE_ENV', 'PG_TEST_ALLOWED_HOSTS'];
  const previous = {};
  for (const key of keys) previous[key] = process.env[key];
  try {
    for (const key of keys) {
      const value = Object.prototype.hasOwnProperty.call(overrides, key) ? overrides[key] : BASE_ENV[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    return fn();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

const TARGET_URL = 'postgresql://tributai_test:secret@127.0.0.1:5432/tributai_pg_test';
const ADMIN_URL = 'postgresql://tributai_test:secret@127.0.0.1:5432/postgres';

test('segurança PG: host autorizado é aceito', () => {
  const info = withEnv({}, () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }));
  assert.equal(info.host, '127.0.0.1');
  assert.equal(info.database, 'tributai_pg_test');
});

test('segurança PG: host não autorizado é recusado mesmo com banco _test', () => {
  withEnv({}, () => {
    assert.throws(
      () => assertSafeTestDatabase('postgresql://u:p@192.168.10.20:5432/tributai_pg_test', { role: 'target' }),
      /não está em PG_TEST_ALLOWED_HOSTS/,
    );
  });
});

test('segurança PG: host de produção é recusado mesmo se listado em PG_TEST_ALLOWED_HOSTS', () => {
  withEnv({ PG_TEST_ALLOWED_HOSTS: '127.0.0.1,db.prod.exemplo.com' }, () => {
    assert.throws(
      () => assertSafeTestDatabase('postgresql://u:p@db.prod.exemplo.com:5432/tributai_pg_test', { role: 'target' }),
      /produção/,
    );
    assert.throws(
      () => assertSafeTestDatabase('postgresql://u:p@production.exemplo.com:5432/postgres', { role: 'admin' }),
      /não está em PG_TEST_ALLOWED_HOSTS|produção/,
    );
  });
});

test('segurança PG: hostnames de produção com separadores são recusados mesmo listados', () => {
  const prodHosts = [
    'db-prod.exemplo.com',
    'prod-db.exemplo.com',
    'postgres-production.exemplo.com',
    'pg-producao.exemplo.com',
    'db_prd.exemplo.com',
    'live.exemplo.com',
    'live',
    'db-live.exemplo.com',
  ];
  for (const host of prodHosts) {
    withEnv({ PG_TEST_ALLOWED_HOSTS: `127.0.0.1,${host}` }, () => {
      assert.throws(
        () => assertSafeTestDatabase(`postgresql://u:p@${host}:5432/tributai_pg_test`, { role: 'target' }),
        /produção/,
        `DATABASE_URL deveria recusar ${host}`,
      );
      assert.throws(
        () => assertSafeTestDatabase(`postgresql://u:p@${host}:5432/postgres`, { role: 'admin' }),
        /produção/,
        `PG_TEST_ADMIN_URL deveria recusar ${host}`,
      );
    });
  }
});

test('segurança PG: hostname normal e hostname com product sem marcador isolado são aceitos', () => {
  const safeHosts = [
    'db-test.exemplo.com',
    'product-db.exemplo.com',
    'db-product.exemplo.com',
    'liverpool.exemplo.com',
  ];
  for (const host of safeHosts) {
    withEnv({ PG_TEST_ALLOWED_HOSTS: `127.0.0.1,${host}` }, () => {
      const info = assertSafeTestDatabase(`postgresql://u:p@${host}:5432/tributai_pg_test`, { role: 'target' });
      assert.equal(info.host, host);
      const admin = assertSafeTestDatabase(`postgresql://u:p@${host}:5432/postgres`, { role: 'admin' });
      assert.equal(admin.host, host);
    });
  }
});

test('segurança PG: banco de teste em servidor não autorizado é recusado', () => {
  withEnv({ PG_TEST_ALLOWED_HOSTS: 'localhost' }, () => {
    assert.throws(
      () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }),
      /não está em PG_TEST_ALLOWED_HOSTS/,
    );
  });
});

test('segurança PG: DATABASE_URL e PG_TEST_ADMIN_URL em servidores diferentes são recusados', () => {
  withEnv({ PG_TEST_ALLOWED_HOSTS: '127.0.0.1,localhost' }, () => {
    const target = assertSafeTestDatabase(TARGET_URL, { role: 'target' });
    const admin = assertSafeTestDatabase('postgresql://u:p@localhost:5432/postgres', { role: 'admin' });
    assert.throws(() => assertSameServer(target, admin), /mesmo servidor PostgreSQL/);
  });
});

test('segurança PG: NODE_ENV=production é recusado', () => {
  withEnv({ NODE_ENV: 'production' }, () => {
    assert.throws(
      () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }),
      /NODE_ENV=production/,
    );
  });
});

test('segurança PG: banco de produção com sufixo _test é recusado', () => {
  withEnv({}, () => {
    assert.throws(
      () => assertSafeTestDatabase('postgresql://u:p@127.0.0.1:5432/tributai_prod_test', { role: 'target' }),
      /banco de produção/,
    );
    assert.throws(
      () => assertSafeTestDatabase('postgresql://u:p@127.0.0.1:5432/tributai_production_test', { role: 'target' }),
      /banco de produção/,
    );
  });
});

test('segurança PG: ausência de PG_TEST_ALLOWED_HOSTS é recusada', () => {
  withEnv({ PG_TEST_ALLOWED_HOSTS: undefined }, () => {
    assert.throws(
      () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }),
      /PG_TEST_ALLOWED_HOSTS é obrigatória/,
    );
  });
  withEnv({ PG_TEST_ALLOWED_HOSTS: '  ' }, () => {
    assert.throws(
      () => assertSafeTestDatabase(ADMIN_URL, { role: 'admin' }),
      /PG_TEST_ALLOWED_HOSTS é obrigatória/,
    );
  });
});

test('segurança PG: lista com curinga ou porta é recusada', () => {
  withEnv({ PG_TEST_ALLOWED_HOSTS: '*' }, () => {
    assert.throws(
      () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }),
      /entrada inválida em PG_TEST_ALLOWED_HOSTS/,
    );
  });
  withEnv({ PG_TEST_ALLOWED_HOSTS: '127.0.0.1:5432' }, () => {
    assert.throws(
      () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }),
      /entrada inválida em PG_TEST_ALLOWED_HOSTS/,
    );
  });
});

test('segurança PG: TRIBUTAI_PG_TEST ausente e banco de sistema continuam recusados', () => {
  withEnv({ TRIBUTAI_PG_TEST: undefined }, () => {
    assert.throws(
      () => assertSafeTestDatabase(TARGET_URL, { role: 'target' }),
      /TRIBUTAI_PG_TEST=1/,
    );
  });
  withEnv({}, () => {
    assert.throws(
      () => assertSafeTestDatabase('postgresql://u:p@127.0.0.1:5432/postgres', { role: 'target' }),
      /banco de sistema/,
    );
  });
});

test('segurança PG: admin em host autorizado e mesmo servidor é aceito', () => {
  withEnv({}, () => {
    const target = assertSafeTestDatabase(TARGET_URL, { role: 'target' });
    const admin = assertSafeTestDatabase(ADMIN_URL, { role: 'admin' });
    assert.doesNotThrow(() => assertSameServer(target, admin));
  });
});
