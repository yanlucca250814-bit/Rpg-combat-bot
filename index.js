const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require('discord.js');

const { Pool } = require('pg');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;
const DATABASE_URL = process.env.DATABASE_URL;

const DEAD_ROLE_ID = '1581064537472368831';
const GOJO_ROLE_ID = '1581465903856615555';
const CEMETERY_CHANNEL_ID = '1581060347685634139';
const ADMIN_USER_IDS = [
  '1317905202623414363',
  '1249465423036944478',
];
const THIEF_ROLE_ID = '1580965376978718794';
const ROUBAR_CHANNEL_ID = '1580947666718818366';
const HOSPEDAGEM_CHANNEL_ID = '1580959374883557467';
const LANCHONETE_CHANNEL_ID = '1580952420635246794';
const BEBIDA_CHANNEL_ID = '1580951800486559966';
const BOSS_MAX_HP = 500;
const BOSS_DAMAGE = 10;
const SANTA_BOSS_PHASES = {
  1: {
    cooldown: 8000,
    attacks: [
      { name: 'Bola de Neve', damage: 10 },
      { name: 'Trenó Desgovernado', damage: 15 },
    ],
  },
  2: {
    cooldown: 6000,
    attacks: [
      { name: 'Tempestade Congelante', damage: 18 },
      { name: 'Presente Explosivo', damage: 22 },
    ],
  },
  3: {
    cooldown: 4000,
    attacks: [
      { name: 'Avalanche Natalina', damage: 25 },
      { name: 'Gnomos Voadores', damage: 30 },
    ],
  },
};
let santaBoss = null;
let santaBossAttackTimer = null;
const santaBossAttacks = new Map();
const santaBossPlayerCooldowns = new Map();
let robberyEventEndsAt = 0;
let robberyEventTimer = null;
const robberyPlayerCooldowns = new Map();

if (!TOKEN) throw new Error('Falta DISCORD_TOKEN');
if (!CLIENT_ID) throw new Error('Falta CLIENT_ID');
if (!GUILD_ID) throw new Error('Falta GUILD_ID');
if (!DATABASE_URL) throw new Error('Falta DATABASE_URL');

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.PGSSL === 'true'
    ? { rejectUnauthorized: false }
    : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const MAX_HP = 100;
const BASE_DAMAGE = 10;
const TURN_TIME = 15000;
const SALARY_AMOUNT = 50;
const SALARY_COOLDOWN = 24 * 60 * 60 * 1000;
const XP_PER_WIN = 25;
const XP_PER_LEVEL = 100;
const ASSAULT_AMOUNT = 25;
const ASSAULT_FAILURE_LIMIT = 3;

// Cargos de patente por nível (não concedem poderes).
const RANK_ROLES = [
  { level: 1, price: 50, id: '1581284714533232641' },
  { level: 5, price: 100, id: '1581284832171008132' },
  { level: 10, price: 150, id: '1581285163730731038' },
  { level: 15, price: 200, id: '1581285580371656714' },
  { level: 20, price: 250, id: '1581285739881304236' },
  { level: 25, price: 300, id: '1581286120711258133' },
  { level: 30, price: 350, id: '1581286310390267956' },
  { level: 35, price: 400, id: '1581286492331048970' },
  { level: 40, price: 450, id: '1581288589256556685' },
  { level: 45, price: 500, id: '1581291344452788325' },
  { level: 50, price: 550, id: '1581291812583243836' },
  { level: 55, price: 600, id: '1581291986726551593' },
  { level: 60, price: 650, id: '1581292582044966922' },
  { level: 65, price: 700, id: '1581292701586817145' },
  { level: 70, price: 750, id: '1581292995104346162' },
  { level: 75, price: 800, id: '1581293189560537221' },
  { level: 80, price: 850, id: '1581294563434307614' },
  { level: 85, price: 900, id: '1581294676387041280' },
  { level: 90, price: 950, id: '1581294774793674823' },
];

const ASSASSIN_ROLE_ID = '1581372668597374996';

const ITEMS = {
  pocao: {
    name: 'Poção de cura',
    price: 50,
    description: 'Recupera 30 HP.',
    type: 'heal',
    amount: 30,
  },
  bomba: {
    name: 'Bomba', price: 40, description: 'Causa 20 de dano.', type: 'damage', amount: 20,
  },
  bengala: {
    name: 'Bengala doce', price: 500, description: 'Use 10 para invocar o Papai Noel.', type: 'special', amount: 0,
  },
  bengala_afiada: {
    name: 'Bengala afiada', price: 0, description: 'Arma especial: causa 20 de dano.', type: 'weapon', amount: 20,
  },
  doce: {
    name: 'Doce', price: 0, description: 'Recupera 10 HP.', type: 'heal', amount: 10,
  },
  gorro: {
    name: 'Gorro do Papai Noel', price: 0, description: 'Reduz em 30% o dano recebido permanentemente.', type: 'defense', amount: 30,
  },
};

const combats = new Map();
const playersInCombat = new Map();
const stunned = new Map();

const buckshotChallenges = new Map();
const buckshotGames = new Map();
const playersInBuckshot = new Map();

// Minigame recreativo /caos (independente do RPG principal).
const chaosGames = new Map();
let nextChaosId = 1;

// Comando recreativo /atacar: placar e cooldown independentes do RPG.
const atacarCooldowns = new Map();
const atacarScores = new Map();
const ATACAR_CHANNEL_ID = '1582060848908607558';
const ATACAR_COOLDOWN_MS = 60 * 1000;
const CHAOS_MAX_PLAYERS = 10;
const CHAOS_TURN_MS = 20000;

let nextCombatId = 1;
let nextBuckshotId = 1;

/* =========================
   BANCO DE DADOS
========================= */

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS players (
      user_id TEXT PRIMARY KEY,
      hp INTEGER NOT NULL DEFAULT 100 CHECK (hp >= 0),
      balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
      last_salary_at TIMESTAMPTZ,
      dead BOOLEAN NOT NULL DEFAULT FALSE,
      xp BIGINT NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 1,
      assault_failures INTEGER NOT NULL DEFAULT 0
    )
  `);

  await pool.query(`
    ALTER TABLE players
    ADD COLUMN IF NOT EXISTS xp BIGINT NOT NULL DEFAULT 0
  `);

  await pool.query(`
    ALTER TABLE players
    ADD COLUMN IF NOT EXISTS level INTEGER NOT NULL DEFAULT 1
  `);

  await pool.query(`
    ALTER TABLE players
    ADD COLUMN IF NOT EXISTS assault_failures INTEGER NOT NULL DEFAULT 0
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS inventory (
      user_id TEXT NOT NULL REFERENCES players(user_id) ON DELETE CASCADE,
      item_id TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
      PRIMARY KEY (user_id, item_id)
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS assassin_contracts (
      id BIGSERIAL PRIMARY KEY,
      guild_id TEXT NOT NULL,
      requester_id TEXT NOT NULL,
      target_id TEXT NOT NULL,
      price BIGINT NOT NULL CHECK (price > 0),
      assassin_id TEXT,
      status TEXT NOT NULL CHECK (
        status IN ('pending', 'active', 'success', 'expired', 'refused', 'cancelled')
      ),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      accepted_at TIMESTAMPTZ,
      deadline TIMESTAMPTZ,
      channel_id TEXT,
      message_id TEXT
    )
  `);

  await pool.query(`
    CREATE UNIQUE INDEX IF NOT EXISTS one_open_contract_per_target
    ON assassin_contracts(guild_id, target_id)
    WHERE status IN ('pending', 'active')
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS assassin_contracts_expiration
    ON assassin_contracts(deadline)
    WHERE status = 'active'
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS safe_rooms (
      user_id TEXT PRIMARY KEY REFERENCES players(user_id) ON DELETE CASCADE,
      entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS damage_buffs (
      user_id TEXT PRIMARY KEY REFERENCES players(user_id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS player_cosmetics (
      user_id TEXT PRIMARY KEY REFERENCES players(user_id) ON DELETE CASCADE,
      santa_hat BOOLEAN NOT NULL DEFAULT FALSE
    )
  `);

  console.log('Banco de dados preparado.');
}

async function ensurePlayer(userId) {
  await pool.query(
    'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
    [userId]
  );
}

async function getPlayer(userId) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `SELECT user_id, hp, balance, last_salary_at, dead, xp, level,
            assault_failures
     FROM players WHERE user_id = $1`,
    [userId]
  );

  return result.rows[0];
  }
async function getHP(userId) {
  const player = await getPlayer(userId);
  return Number(player.hp);
}

function getRankForLevel(level) {
  return [...RANK_ROLES].reverse().find(rank => level >= rank.level) || RANK_ROLES[0];
}

async function syncRankRole(userId, level, guildId = GUILD_ID) {
  const guild = await client.guilds.fetch(guildId);
  const member = await guild.members.fetch(userId);
  const desired = getRankForLevel(Number(level));
  const rankRoleIds = new Set(RANK_ROLES.map(rank => rank.id));

  const oldRankRoles = member.roles.cache
    .filter(role => rankRoleIds.has(role.id) && role.id !== desired.id)
    .map(role => role.id);

  if (oldRankRoles.length) {
    await member.roles.remove(oldRankRoles, 'Atualização automática da patente por nível');
  }

  if (!member.roles.cache.has(desired.id)) {
    await member.roles.add(desired.id, 'Patente correspondente ao nível do jogador');
  }

  return desired;
}

async function addXP(userId, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('A quantidade de XP deve ser maior que zero.');
  }

  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players
     SET xp = xp + $2,
         level = FLOOR((xp + $2)::NUMERIC / $3)::INTEGER + 1
     WHERE user_id = $1
     RETURNING xp, level`,
    [userId, amount, XP_PER_LEVEL]
  );

  const player = {
    xp: Number(result.rows[0].xp),
    level: Number(result.rows[0].level),
  };

  try {
    await syncRankRole(userId, player.level);
  } catch (error) {
    console.error(`Não foi possível atualizar a patente de ${userId}:`, error);
  }

  return player;
}

async function recordAssaultFailure(userId) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players
     SET assault_failures = assault_failures + 1
     WHERE user_id = $1
     RETURNING assault_failures`,
    [userId]
  );

  return Number(result.rows[0].assault_failures);
}

async function stealMoney(targetId, amount) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [targetId]
    );

    const target = await db.query(
      'SELECT balance FROM players WHERE user_id = $1 FOR UPDATE',
      [targetId]
    );

    const balance = Number(target.rows[0].balance);

    if (balance < amount) {
      await db.query('COMMIT');
      return { success: false, balance };
    }

    const result = await db.query(
      `UPDATE players SET balance = balance - $2
       WHERE user_id = $1 RETURNING balance`,
      [targetId, amount]
    );

    await db.query('COMMIT');

    return {
      success: true,
      balance: Number(result.rows[0].balance),
    };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function isDead(guild, userId) {
  const player = await getPlayer(userId);

  if (player.dead || Number(player.hp) <= 0) return true;

  try {
    const member = await guild.members.fetch(userId);
    return member.roles.cache.has(DEAD_ROLE_ID);
  } catch (error) {
    console.error('Erro ao verificar cargo de morto:', error);
    return false;
  }
}


function getAssassinPrice(level) {
  return getRankForLevel(Number(level)).price;
}

function assassinButtons(contractId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`assassin:accept:${contractId}`)
        .setLabel('Aceitar contrato')
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(`assassin:refuse:${contractId}`)
        .setLabel('Recusar contrato')
        .setStyle(ButtonStyle.Secondary)
    ),
  ];
}

async function createAssassinContract(guildId, requesterId, targetId, price) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [requesterId]
    );

    const requester = await db.query(
      'SELECT balance FROM players WHERE user_id = $1 FOR UPDATE',
      [requesterId]
    );

    if (Number(requester.rows[0].balance) < price) {
      throw new Error(`Saldo insuficiente. O contrato custa R$${price}.`);
    }

    const existing = await db.query(
      `SELECT id FROM assassin_contracts
       WHERE guild_id = $1 AND target_id = $2
         AND status IN ('pending', 'active')
       LIMIT 1`,
      [guildId, targetId]
    );

    if (existing.rowCount) {
      throw new Error('Esse alvo já possui um contrato pendente ou ativo.');
    }

    await db.query(
      'UPDATE players SET balance = balance - $2 WHERE user_id = $1',
      [requesterId, price]
    );

    const inserted = await db.query(
      `INSERT INTO assassin_contracts
       (guild_id, requester_id, target_id, price, status)
       VALUES ($1, $2, $3, $4, 'pending')
       RETURNING id`,
      [guildId, requesterId, targetId, price]
    );

    await db.query('COMMIT');
    return String(inserted.rows[0].id);
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') {
      throw new Error('Esse alvo já possui um contrato pendente ou ativo.');
    }
    throw error;
  } finally {
    db.release();
  }
}

async function refundPendingAssassinContract(contractId) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    const result = await db.query(
      `SELECT * FROM assassin_contracts
       WHERE id = $1 AND status = 'pending'
       FOR UPDATE`,
      [contractId]
    );

    if (!result.rowCount) {
      await db.query('COMMIT');
      return false;
    }

    const contract = result.rows[0];
    await db.query(
      `UPDATE assassin_contracts SET status = 'refused'
       WHERE id = $1`,
      [contractId]
    );
    await db.query(
      `UPDATE players SET balance = balance + $2 WHERE user_id = $1`,
      [contract.requester_id, Number(contract.price)]
    );

    await db.query('COMMIT');
    return true;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}
async function acceptAssassinContract(contractId, assassinId) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    const result = await db.query(
      `SELECT * FROM assassin_contracts
       WHERE id = $1 AND status = 'pending'
       FOR UPDATE`,
      [contractId]
    );

    if (!result.rowCount) {
      throw new Error('Esse contrato não está mais disponível.');
    }

    const contract = result.rows[0];

    if (contract.requester_id === assassinId) {
      throw new Error('Você não pode aceitar um contrato que você mesmo criou.');
    }

    const target = await db.query(
      'SELECT dead, hp FROM players WHERE user_id = $1',
      [contract.target_id]
    );

    if (target.rowCount && (target.rows[0].dead || Number(target.rows[0].hp) <= 0)) {
      await db.query(
        `UPDATE assassin_contracts SET status = 'cancelled' WHERE id = $1`,
        [contractId]
      );

      await db.query(
        `UPDATE players SET balance = balance + $2 WHERE user_id = $1`,
        [contract.requester_id, Number(contract.price)]
      );

      await db.query('COMMIT');
      return { cancelled: true };
    }

    const updated = await db.query(
      `UPDATE assassin_contracts
       SET status = 'active',
           assassin_id = $2,
           accepted_at = NOW(),
           deadline = NOW() + INTERVAL '1 hour'
       WHERE id = $1 AND status = 'pending'
       RETURNING deadline`,
      [contractId, assassinId]
    );

    if (!updated.rowCount) {
      throw new Error('Outro assassino já respondeu a esse contrato.');
    }

    await db.query('COMMIT');

    return {
      cancelled: false,
      deadline: updated.rows[0].deadline,
      targetId: contract.target_id,
      price: Number(contract.price),
    };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function lockContractPlayers(db, ids) {
  const uniqueIds = [...new Set(ids.filter(Boolean))].sort();
  if (!uniqueIds.length) return;

  await db.query(
    `INSERT INTO players (user_id)
     SELECT unnest($1::text[])
     ON CONFLICT (user_id) DO NOTHING`,
    [uniqueIds]
  );

  await db.query(
    `SELECT user_id FROM players
     WHERE user_id = ANY($1::text[])
     ORDER BY user_id
     FOR UPDATE`,
    [uniqueIds]
  );
}

async function settleExpiredAssassinContract(contractId) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    const result = await db.query(
      `SELECT * FROM assassin_contracts
       WHERE id = $1 AND status = 'active'
         AND deadline <= NOW()
       FOR UPDATE`,
      [contractId]
    );

    if (!result.rowCount) {
      await db.query('COMMIT');
      return false;
    }

    const contract = result.rows[0];
    const price = Number(contract.price);
    const penalty = Math.floor(price / 2);

    await lockContractPlayers(db, [
      contract.requester_id,
      contract.assassin_id,
    ]);

    const assassin = await db.query(
      'SELECT balance FROM players WHERE user_id = $1',
      [contract.assassin_id]
    );

    const available = Number(assassin.rows[0].balance);
    const actualPenalty = Math.min(available, penalty);

    await db.query(
      `UPDATE players SET balance = balance + $2 WHERE user_id = $1`,
      [contract.requester_id, price + actualPenalty]
    );

    if (actualPenalty > 0) {
      await db.query(
        `UPDATE players SET balance = balance - $2 WHERE user_id = $1`,
        [contract.assassin_id, actualPenalty]
      );
    }

    await db.query(
      `UPDATE assassin_contracts SET status = 'expired' WHERE id = $1`,
      [contractId]
    );

    await db.query('COMMIT');

    return {
      price,
      penalty: actualPenalty,
      requesterId: contract.requester_id,
      assassinId: contract.assassin_id,
      channelId: contract.channel_id,
      messageId: contract.message_id,
    };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function resolveAssassinContractOnDeath(
  guildId,
  targetId,
  killerId = null
) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    const result = await db.query(
      `SELECT * FROM assassin_contracts
       WHERE guild_id = $1 AND target_id = $2
         AND status IN ('pending', 'active')
       ORDER BY id DESC
       LIMIT 1
       FOR UPDATE`,
      [guildId, targetId]
    );

    if (!result.rowCount) {
      await db.query('COMMIT');
      return null;
    }

    const contract = result.rows[0];
    const price = Number(contract.price);

    if (contract.status === 'pending') {
      await lockContractPlayers(db, [contract.requester_id]);

      await db.query(
        `UPDATE players SET balance = balance + $2 WHERE user_id = $1`,
        [contract.requester_id, price]
      );

      await db.query(
        `UPDATE assassin_contracts SET status = 'cancelled' WHERE id = $1`,
        [contract.id]
      );

      await db.query('COMMIT');

      return {
        status: 'cancelled',
        requesterId: contract.requester_id,
        price,
        channelId: contract.channel_id,
        messageId: contract.message_id,
      };
    }

    const expired =
      contract.deadline &&
      new Date(contract.deadline).getTime() <= Date.now();

    if (expired) {
      await db.query('ROLLBACK');

      const settled = await settleExpiredAssassinContract(contract.id);

      return settled
        ? { status: 'expired', ...settled }
        : null;
    }

    if (
      killerId &&
      killerId === contract.assassin_id &&
      killerId !== targetId
    ) {
      await lockContractPlayers(db, [contract.assassin_id]);

      await db.query(
        `UPDATE players SET balance = balance + $2 WHERE user_id = $1`,
        [contract.assassin_id, price]
      );

      await db.query(
        `UPDATE assassin_contracts SET status = 'success' WHERE id = $1`,
        [contract.id]
      );

      await db.query('COMMIT');

      return {
        status: 'success',
        assassinId: contract.assassin_id,
        price,
        channelId: contract.channel_id,
        messageId: contract.message_id,
      };
    }

    await lockContractPlayers(db, [contract.requester_id]);

    await db.query(
      `UPDATE players SET balance = balance + $2 WHERE user_id = $1`,
      [contract.requester_id, price]
    );

    await db.query(
      `UPDATE assassin_contracts SET status = 'cancelled' WHERE id = $1`,
      [contract.id]
    );

    await db.query('COMMIT');

    return {
      status: 'cancelled',
      requesterId: contract.requester_id,
      price,
      channelId: contract.channel_id,
      messageId: contract.message_id,
    };
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
      }
async function updateAssassinContractMessage(channelId, messageId, content) {
  if (!channelId || !messageId) return;

  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.isTextBased()) return;
    const message = await channel.messages.fetch(messageId);
    await message.edit({ content, components: [] });
  } catch (error) {
    console.error('Não foi possível atualizar a mensagem do contrato:', error);
  }
}

async function processExpiredAssassinContracts() {
  const result = await pool.query(
    `SELECT id FROM assassin_contracts
     WHERE status = 'active' AND deadline <= NOW()
     ORDER BY deadline ASC
     LIMIT 50`
  );

  for (const row of result.rows) {
    try {
      const settled = await settleExpiredAssassinContract(String(row.id));
      if (settled) {
        console.log(`Contrato ${row.id} expirou. Penalidade: R$${settled.penalty}.`);
        await updateAssassinContractMessage(
          settled.channelId,
          settled.messageId,
          `⌛ **CONTRATO EXPIRADO!**\n\n` +
          `O prazo acabou antes da eliminação.\n` +
          `💰 O contratante recebeu o reembolso de R$${settled.price}.\n` +
          `🚔 O assassino perdeu **R$${settled.penalty}** como penalidade.`
        );
      }
    } catch (error) {
      console.error(`Erro ao expirar contrato ${row.id}:`, error);
    }
  }
}


async function markDead(guildId, userId, killerId = null) {
  const update = await pool.query(
    `UPDATE players SET hp = 0, dead = TRUE
     WHERE user_id = $1 AND dead = FALSE
     RETURNING user_id`,
    [userId]
  );

  const firstAnnouncement = update.rowCount > 0;

  if (firstAnnouncement) {
    try {
      const contractResult = await resolveAssassinContractOnDeath(guildId, userId, killerId);
      if (contractResult?.status === 'success') {
        console.log(`Contrato concluído: assassino ${contractResult.assassinId} recebeu R$${contractResult.price}.`);
        await updateAssassinContractMessage(
          contractResult.channelId,
          contractResult.messageId,
          `✅ **CONTRATO CONCLUÍDO!**\n\n` +
          `🗡️ Assassino: <@${contractResult.assassinId}>\n` +
          `💀 O alvo foi eliminado dentro do prazo.\n` +
          `💰 Recompensa paga: **R$${contractResult.price}**.`
        );
      } else if (contractResult?.status === 'expired') {
        await updateAssassinContractMessage(
          contractResult.channelId,
          contractResult.messageId,
          `⌛ **CONTRATO EXPIRADO!**\n\n` +
          `O prazo acabou antes da eliminação.\n` +
          `💰 O contratante recebeu o reembolso de R$${contractResult.price}.\n` +
          `🚔 O assassino perdeu **R$${contractResult.penalty}** como penalidade.`
        );
      } else if (contractResult?.status === 'cancelled') {
        await updateAssassinContractMessage(
          contractResult.channelId,
          contractResult.messageId,
          `❌ **CONTRATO CANCELADO!**\n\n` +
          `O alvo morreu antes da conclusão do contrato.\n` +
          `💰 O contratante recebeu o reembolso de **R$${contractResult.price}**.`
        );
      }
    } catch (error) {
      console.error('Erro ao resolver contrato após morte:', error);
    }
  }

  try {
    const guild = await client.guilds.fetch(guildId);

    try {
      const member = await guild.members.fetch(userId);

      if (!member.roles.cache.has(DEAD_ROLE_ID)) {
        await member.roles.add(DEAD_ROLE_ID, 'Jogador chegou a 0 HP');
      }
    } catch (error) {
      console.error('Erro ao aplicar cargo morto:', error);
    }

    try {
      const cemetery = await guild.channels.fetch(CEMETERY_CHANNEL_ID);

      if (firstAnnouncement && cemetery?.isTextBased()) {
        await cemetery.send(
          `💀 <@${userId}> morreu e foi enviado ao cemitério!`
        );
      }
    } catch (error) {
      console.error('Erro ao anunciar no cemitério:', error);
    }
  } catch (error) {
    console.error('Erro ao processar morte:', error);
  }
}

async function isHoused(userId) {
  const r = await pool.query('SELECT 1 FROM safe_rooms WHERE user_id = $1', [userId]);
  return r.rowCount > 0;
}

async function getOutgoingDamage(userId, amount) {
  const weapon = await pool.query(
    `SELECT quantity FROM inventory WHERE user_id=$1 AND item_id='bengala_afiada'`,
    [userId]
  );
  const weaponMultiplier = weapon.rowCount && Number(weapon.rows[0].quantity) > 0 ? 2 : 1;
  return Math.max(1, Math.floor(Number(amount) * weaponMultiplier * await getDamageMultiplier(userId)));
}

async function getDamageMultiplier(userId) {
  if (!userId) return 1;

  const result = await pool.query(
    `SELECT (expires_at > NOW()) AS active
     FROM damage_buffs WHERE user_id = $1`,
    [userId]
  );

  if (!result.rowCount) return 1;

  if (!result.rows[0].active) {
    await pool.query('DELETE FROM damage_buffs WHERE user_id = $1', [userId]);
    return 1;
  }

  return 1.5;
}

async function hasSantaHat(userId) {
  if (!userId) return false;

  const result = await pool.query(
    `SELECT EXISTS (
       SELECT 1 FROM player_cosmetics
       WHERE user_id = $1 AND santa_hat = TRUE
     ) AS equipped`,
    [userId]
  );

  return result.rows[0]?.equipped === true;
}

async function takeDamage(guildId, userId, amount, killerId = null) {
  await ensurePlayer(userId);
  if (await isHoused(userId)) return getHP(userId);

  const baseAmount = Math.max(0, Math.floor(Number(amount) || 0));
  const hatMultiplier = (await hasSantaHat(userId)) ? 0.7 : 1;
  const finalAmount = Math.max(0, Math.floor(baseAmount * hatMultiplier));

  const result = await pool.query(
    `UPDATE players SET hp = GREATEST(0, hp - $2)
     WHERE user_id = $1 RETURNING hp`,
    [userId, finalAmount]
  );

  const remaining = Number(result.rows[0].hp);
  if (remaining === 0) await markDead(guildId, userId, killerId);
  return remaining;
}

function getSantaBossPhase() {
  if (!santaBoss) return 1;
  const ratio = santaBoss.hp / BOSS_MAX_HP;
  if (ratio <= 0.20) return 3;
  if (ratio <= 0.50) return 2;
  return 1;
}

function getSantaBossPhaseText() {
  const phase = getSantaBossPhase();
  if (phase === 1) return '🎅 Fase 1 — Papai Noel';
  if (phase === 2) return '❄️ Fase 2 — Papai Noel Furioso';
  return '🔥 Fase 3 — Papai Noel Enfurecido';
}

function scheduleSantaBossAttack() {
  if (!santaBoss || santaBoss.hp <= 0) return;
  if (santaBossAttackTimer) clearTimeout(santaBossAttackTimer);

  const phase = getSantaBossPhase();
  santaBossAttackTimer = setTimeout(() => {
    launchSantaBossAttack().catch(error => {
      console.error('Erro no ataque do Papai Noel:', error);
    });
  }, SANTA_BOSS_PHASES[phase].cooldown);
}

async function launchSantaBossAttack() {
  if (!santaBoss || santaBoss.hp <= 0) return;

  if (santaBoss.stunnedUntil && Date.now() < santaBoss.stunnedUntil) {
    scheduleSantaBossAttack();
    return;
  }

  const phase = getSantaBossPhase();
  const guild = await client.guilds.fetch(santaBoss.guildId);
  const potentialTargets = phase === 3
    ? [...santaBoss.participants]
    : (santaBoss.lastHit ? [santaBoss.lastHit] : []);

  const targets = [];
  for (const userId of potentialTargets) {
    if (!(await isDead(guild, userId)) && !(await isHoused(userId))) {
      targets.push(userId);
    }
  }

  if (!targets.length) {
    scheduleSantaBossAttack();
    return;
  }

  const attacks = SANTA_BOSS_PHASES[phase].attacks;
  const attack = attacks[Math.floor(Math.random() * attacks.length)];
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const attackData = {
    id,
    phase,
    attack,
    targets,
    responses: new Map(),
    guildId: santaBoss.guildId,
    message: null,
    timer: null,
  };
  santaBossAttacks.set(id, attackData);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`santadef:parry:${id}`).setLabel('Parry').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`santadef:escudo:${id}`).setLabel('Escudo').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`santadef:esquiva:${id}`).setLabel('Esquiva').setStyle(ButtonStyle.Secondary)
  );

  try {
    const channel = await client.channels.fetch(santaBoss.channelId);
    if (!channel?.isTextBased()) throw new Error('Canal do boss indisponível.');

    attackData.message = await channel.send({
      content:
        `🎅 **PAPAI NOEL ESTÁ ATACANDO!**\n\n` +
        `⚔️ Ataque: **${attack.name}**\n` +
        `💥 Dano: **${attack.damage} HP**\n` +
        `❤️ Vida do boss: **${santaBoss.hp}/${BOSS_MAX_HP} HP**\n` +
        `${getSantaBossPhaseText()}\n\n` +
        `🎯 Alvos: ${targets.map(userId => `<@${userId}>`).join(', ')}\n` +
        `Cada alvo tem 15 segundos para escolher uma defesa.`,
      components: [row],
    });

    attackData.timer = setTimeout(() => {
      resolveSantaBossAttack(id).catch(error => {
        console.error('Erro ao resolver ataque do Papai Noel:', error);
      });
    }, TURN_TIME);
  } catch (error) {
    santaBossAttacks.delete(id);
    console.error('Não foi possível publicar o ataque do Papai Noel:', error);
    scheduleSantaBossAttack();
  }
}

async function resolveSantaBossAttack(id) {
  const data = santaBossAttacks.get(id);
  if (!data) return;
  santaBossAttacks.delete(id);
  if (data.timer) clearTimeout(data.timer);

  if (!santaBoss || santaBoss.hp <= 0) {
    await data.message?.edit({ content: '🎅 O combate terminou.', components: [] }).catch(() => {});
    return;
  }

  const results = [];
  for (const userId of data.targets) {
    if (await isDead(await client.guilds.fetch(data.guildId), userId)) continue;

    const defense = data.responses.get(userId);
    let damage = data.attack.damage;
    let outcome = 'não escolheu uma defesa';

    if (defense) {
      const roll = Math.random() * 100;
      const successChance = defense === 'escudo' ? 30 : 20;
      if (roll <= successChance) {
        damage = 0;
        outcome = `${defense} bem-sucedido`;
        if (defense === 'escudo') {
          santaBoss.stunnedUntil = Date.now() + 30000;
          outcome += ' — Papai Noel ficou atordoado por 30 segundos';
        }
      } else {
        outcome = `${defense} falhou`;
      }
    }

    if (damage > 0) {
      const hp = await takeDamage(data.guildId, userId, damage, null);
      results.push(`💥 <@${userId}> ${outcome} e recebeu **${damage} de dano**. HP: **${hp}/${MAX_HP}**.`);
    } else {
      results.push(`🛡️ <@${userId}>: ${outcome}.`);
    }
  }

  await data.message?.edit({
    content: `🎅 **ATAQUE DO PAPAI NOEL RESOLVIDO!**\n⚔️ ${data.attack.name}\n${results.join('\n') || 'Nenhum alvo recebeu dano.'}`,
    components: [],
  }).catch(() => {});

  scheduleSantaBossAttack();
}

async function finishSantaBoss(winner) {
  if (!santaBoss || santaBoss.hp > 0) return null;
  if (santaBossAttackTimer) clearTimeout(santaBossAttackTimer);
  santaBossAttackTimer = null;

  for (const attack of santaBossAttacks.values()) {
    if (attack.timer) clearTimeout(attack.timer);
    await attack.message?.edit({ content: '🎅 O Papai Noel foi derrotado. Ataque cancelado.', components: [] }).catch(() => {});
  }
  santaBossAttacks.clear();

  const roll = Math.random() * 100;
  let rewardText;
  if (roll < 50) {
    await pool.query('UPDATE players SET balance=balance+2500 WHERE user_id=$1', [winner]);
    rewardText = '💰 **R$2.500**';
  } else if (roll < 75) {
    await pool.query(`INSERT INTO inventory(user_id,item_id,quantity) VALUES($1,'bengala_afiada',1) ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=inventory.quantity+1`, [winner]);
    rewardText = '🗡️ **Bengala afiada**';
  } else if (roll < 95) {
    await pool.query(`INSERT INTO inventory(user_id,item_id,quantity) VALUES($1,'doce',100) ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=inventory.quantity+100`, [winner]);
    rewardText = '🍬 **100 doces**';
  } else {
    await pool.query(`INSERT INTO player_cosmetics(user_id,santa_hat) VALUES($1,TRUE) ON CONFLICT(user_id) DO UPDATE SET santa_hat=TRUE`, [winner]);
    rewardText = '🎅 **Gorro permanente** (reduz 30% do dano recebido)';
  }

  santaBoss = null;
  return rewardText;
}

async function attackSantaBoss(interaction, userId) {
  if (!santaBoss || santaBoss.hp <= 0) {
    throw new Error('Não existe um Papai Noel ativo. Use 10 bengalas doces para invocá-lo.');
  }
  if (await isDead(interaction.guild, userId)) throw new Error('Jogadores mortos não podem atacar o boss.');
  if (await isHoused(userId)) throw new Error('Você está hospedado e não pode atacar. Use /sair primeiro.');

  const now = Date.now();
  const nextAttackAt = santaBossPlayerCooldowns.get(userId) || 0;
  if (now < nextAttackAt) {
    const seconds = Math.ceil((nextAttackAt - now) / 1000);
    throw new Error(`Aguarde ${seconds} segundo(s) para atacar o Papai Noel novamente.`);
  }
  santaBossPlayerCooldowns.set(userId, now + 3000);

  const inv = await pool.query(
    `SELECT quantity FROM inventory WHERE user_id=$1 AND item_id='bengala_afiada'`,
    [userId]
  );
  const weaponDamage = inv.rowCount && Number(inv.rows[0].quantity) > 0 ? 20 : BOSS_DAMAGE;
  const baseDamage = Math.max(1, Math.floor(weaponDamage * await getDamageMultiplier(userId)));

  const phase = getSantaBossPhase();
  const defense = ['parry', 'escudo', 'esquiva'][Math.floor(Math.random() * 3)];
  const defended = Math.random() < 0.25;
  const damage = defended ? Math.max(1, Math.floor(baseDamage * 0.5)) : baseDamage;

  santaBoss.participants.add(userId);
  santaBoss.hp = Math.max(0, santaBoss.hp - damage);
  santaBoss.lastHit = userId;

  if (santaBoss.hp <= 0) {
    const rewardText = await finishSantaBoss(userId);
    return interaction.reply({
      content: `🎉 **PAPAI NOEL DERROTADO!**\n⚔️ Último golpe: <@${userId}>.\n🏆 Recompensa: ${rewardText}`,
    });
  }

  const newPhase = getSantaBossPhase();
  let phaseNotice = '';
  if (newPhase !== phase) {
    phaseNotice = `\n\n🚨 **${getSantaBossPhaseText()}!** Os ataques do boss ficaram mais fortes.`;
    scheduleSantaBossAttack();
  }

  return interaction.reply({
    content:
      `⚔️ <@${userId}> atacou o Papai Noel e causou **${damage} de dano**!` +
      (defended ? `\n🛡️ Papai Noel usou **${defense}** e reduziu o dano recebido!` : '') +
      `\n❤️ Boss: **${santaBoss.hp}/${BOSS_MAX_HP} HP**.\n${getSantaBossPhaseText()}` + phaseNotice,
  });
}

async function healPlayer(userId, amount) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players SET hp = LEAST($2, hp + $3)
     WHERE user_id = $1 AND dead = FALSE
     RETURNING hp`,
    [userId, MAX_HP, amount]
  );

  if (!result.rowCount) {
    throw new Error('O jogador está morto e não pode receber cura.');
  }

  return Number(result.rows[0].hp);
}

async function attackSantaBoss(interaction, userId) {
  if (!santaBoss || santaBoss.hp <= 0) {
    throw new Error('Não existe um Papai Noel ativo. Use 10 bengalas doces para invocá-lo.');
  }
  if (await isDead(interaction.guild, userId)) throw new Error('Jogadores mortos não podem atacar o boss.');
  if (await isHoused(userId)) throw new Error('Você está hospedado e não pode atacar. Use /sair primeiro.');
  const inv = await pool.query('SELECT quantity FROM inventory WHERE user_id=$1 AND item_id=$2', [userId, 'bengala_afiada']);
  const weaponDamage = inv.rowCount && Number(inv.rows[0].quantity) > 0 ? 20 : BOSS_DAMAGE;
  const damage = Math.max(1, Math.floor(weaponDamage * await getDamageMultiplier(userId)));
  santaBoss.hp = Math.max(0, santaBoss.hp - damage);
  santaBoss.lastHit = userId;
  if (santaBoss.hp > 0) {
    return interaction.reply({ content: `🎅 <@${userId}> atacou o Papai Noel e causou **${damage} de dano**!
❤️ Boss: **${santaBoss.hp}/${BOSS_MAX_HP} HP**.` });
  }
  const winner = userId;
  const roll = Math.random() * 100;
  let rewardText = '';
  if (roll < 50) {
    await pool.query('UPDATE players SET balance=balance+2500 WHERE user_id=$1', [winner]);
    rewardText = '💰 **R$2.500**';
  } else if (roll < 75) {
    await pool.query(`INSERT INTO inventory(user_id,item_id,quantity) VALUES($1,'bengala_afiada',1) ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=inventory.quantity+1`, [winner]);
    rewardText = '🗡️ **Bengala afiada** (20 de dano)';
  } else if (roll < 95) {
    await pool.query(`INSERT INTO inventory(user_id,item_id,quantity) VALUES($1,'doce',100) ON CONFLICT(user_id,item_id) DO UPDATE SET quantity=inventory.quantity+100`, [winner]);
    rewardText = '🍬 **100 doces** (cada um cura 10 HP)';
  } else {
    await pool.query(`INSERT INTO player_cosmetics(user_id,santa_hat) VALUES($1,TRUE) ON CONFLICT(user_id) DO UPDATE SET santa_hat=TRUE`, [winner]);
    rewardText = '🎅 **Gorro permanente** (reduz 30% do dano recebido)';
  }
  santaBoss = null;
  return interaction.reply({ content: `🎉 **PAPAI NOEL DERROTADO!**
⚔️ Último golpe: <@${winner}>.
🏆 Recompensa: ${rewardText}` });
}

function isStunned(userId) {
  const until = stunned.get(userId);

  if (!until) return false;

  if (Date.now() >= until) {
    stunned.delete(userId);
    return false;
  }

  return true;
}

/* =========================
   COMBATE NORMAL
========================= */

function release(combat) {
  if (!combat) return;

  clearTimeout(combat.timer);
  combat.phase = 'done';
  combats.delete(combat.id);
  playersInCombat.delete(combat.attacker);
  playersInCombat.delete(combat.defender);
}

async function finishTimeout(combat, phase) {
  if (combat.phase !== phase) return;

  combat.phase = 'resolving';

  try {
    const remaining = await takeDamage(
      combat.guildId,
      combat.defender,
      await getOutgoingDamage(combat.attacker, BASE_DAMAGE),
      combat.attacker
    );

    let rewardMessage = '';

    if (remaining === 0) {
      const attackerHP = await getHP(combat.attacker);

      if (attackerHP > 0) {
        const reward = await addXP(combat.attacker, XP_PER_WIN);

        rewardMessage =
          `\n🏆 <@${combat.attacker}> venceu e recebeu **${XP_PER_WIN} XP**!` +
          ` Nível: **${reward.level}**.`;
      }
    }

    await combat.message.edit({
      content:
        `⏰ O tempo acabou!\n` +
        `<@${combat.defender}> recebeu 10 de dano.\n` +
        `❤️ HP restante: **${remaining}/${MAX_HP}**` +
        (remaining === 0
          ? '\n💀 O jogador morreu e recebeu o cargo morto!'
          : '') +
        rewardMessage,
      components: [],
    });
  } catch (error) {
    console.error('Erro ao finalizar tempo:', error);

    await combat.message.edit({
      content: 'O tempo acabou, mas ocorreu um erro ao aplicar o resultado.',
      components: [],
    }).catch(() => {});
  } finally {
    release(combat);
  }
}

function defenseButtons(id) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`defesa:parry:${id}`)
        .setLabel('Parry')
        .setStyle(ButtonStyle.Primary),

      new ButtonBuilder()
        .setCustomId(`defesa:escudo:${id}`)
        .setLabel('Escudo')
        .setStyle(ButtonStyle.Success),

      new ButtonBuilder()
        .setCustomId(`defesa:esquiva:${id}`)
        .setLabel('Esquiva')
        .setStyle(ButtonStyle.Secondary)
    ),
  ];
    }
function shopButtons() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId('loja:comprar:pocao')
        .setLabel('Poção — R$50')
        .setStyle(ButtonStyle.Success),

      new ButtonBuilder()
        .setCustomId('loja:comprar:bomba')
        .setLabel('Bomba — R$40')
        .setStyle(ButtonStyle.Danger)
    ),
    new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId('loja:comprar:bengala').setLabel('Bengala doce — R$500').setStyle(ButtonStyle.Primary)
    ),
  ];
}

async function buyItem(userId, itemId) {
  const item = ITEMS[itemId];
  if (!item) throw new Error('Esse item não existe na loja.');

  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [userId]
    );

    const player = await db.query(
      'SELECT balance FROM players WHERE user_id = $1 FOR UPDATE',
      [userId]
    );

    if (Number(player.rows[0].balance) < item.price) {
      throw new Error('Saldo insuficiente para comprar esse item.');
    }

    await db.query(
      'UPDATE players SET balance = balance - $2 WHERE user_id = $1',
      [userId, item.price]
    );

    await db.query(
      `INSERT INTO inventory (user_id, item_id, quantity)
       VALUES ($1, $2, 1)
       ON CONFLICT (user_id, item_id)
       DO UPDATE SET quantity = inventory.quantity + 1`,
      [userId, itemId]
    );

    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function getInventory(userId) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `SELECT item_id, quantity FROM inventory
     WHERE user_id = $1 AND quantity > 0 ORDER BY item_id`,
    [userId]
  );

  return result.rows;
}

async function changeItem(userId, targetId, itemId, useNow, guildId) {
  const item = ITEMS[itemId];
  if (!item) throw new Error('Item inválido.');

  const db = await pool.connect();
  let newHP = null;

  try {
    await db.query('BEGIN');

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [userId]
    );

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [targetId]
    );

    const inventory = await db.query(
      `SELECT quantity FROM inventory
       WHERE user_id = $1 AND item_id = $2 FOR UPDATE`,
      [userId, itemId]
    );

    if (!inventory.rowCount || Number(inventory.rows[0].quantity) < 1) {
      throw new Error('Você não possui esse item no inventário!');
    }

    if (useNow) {
      if (item.type !== 'heal' && item.type !== 'defense' && await isHoused(targetId)) {
        throw new Error('Esse jogador está hospedado e não pode receber dano.');
      }
      const target = await db.query(
        'SELECT hp, dead FROM players WHERE user_id = $1 FOR UPDATE',
        [targetId]
      );
      if (target.rows[0].dead || Number(target.rows[0].hp) <= 0) {
        throw new Error('Esse jogador está morto e não pode receber o item.');
      }

      if (item.type === 'defense') {
        await db.query(`INSERT INTO player_cosmetics(user_id,santa_hat) VALUES($1,TRUE) ON CONFLICT(user_id) DO UPDATE SET santa_hat=TRUE`, [targetId]);
      } else {
        newHP = item.type === 'heal'
          ? Math.min(MAX_HP, Number(target.rows[0].hp) + item.amount)
          : Math.max(0, Number(target.rows[0].hp) - item.amount);
        await db.query('UPDATE players SET hp = $2 WHERE user_id = $1', [targetId, newHP]);
      }
    } else {
      if (userId === targetId) {
        throw new Error('Escolha outra pessoa para receber o item.');
      }

      await db.query(
        `INSERT INTO inventory (user_id, item_id, quantity)
         VALUES ($1, $2, 1)
         ON CONFLICT (user_id, item_id)
         DO UPDATE SET quantity = inventory.quantity + 1`,
        [targetId, itemId]
      );
    }

    await db.query(
      `UPDATE inventory SET quantity = quantity - 1
       WHERE user_id = $1 AND item_id = $2`,
      [userId, itemId]
    );

    await db.query(
      `DELETE FROM inventory
       WHERE user_id = $1 AND item_id = $2 AND quantity <= 0`,
      [userId, itemId]
    );

    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }

  if (useNow && ['damage', 'weapon'].includes(item.type) && newHP === 0) {
    await markDead(guildId, targetId, userId === targetId ? null : userId);
  }

  return newHP;
}

/* =========================
   DINHEIRO
========================= */

async function transferMoney(fromId, toId, amount) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error('Informe um valor inteiro maior que zero.');
  }

  if (fromId === toId) {

      throw new Error('Você não pode transferir dinheiro para si mesmo.');
  }

  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [fromId]
    );

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [toId]
    );

    const sender = await db.query(
      'SELECT balance FROM players WHERE user_id = $1 FOR UPDATE',
      [fromId]
    );

    if (Number(sender.rows[0].balance) < amount) {
      throw new Error('Saldo insuficiente para fazer essa transferência.');
    }

    await db.query(
      'UPDATE players SET balance = balance - $2 WHERE user_id = $1',
      [fromId, amount]
    );

    await db.query(
      'UPDATE players SET balance = balance + $2 WHERE user_id = $1',
      [toId, amount]
    );

    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function adminMoney(targetId, action, amount) {
  if (!Number.isSafeInteger(amount) || amount < 0) {
    throw new Error('Valor inválido.');
  }

  await ensurePlayer(targetId);

  let result;

  if (action === 'adicionar') {
    result = await pool.query(
      `UPDATE players SET balance = balance + $2
       WHERE user_id = $1 RETURNING balance`,
      [targetId, amount]
    );
  } else if (action === 'retirar') {
    result = await pool.query(
      `UPDATE players SET balance = balance - $2
       WHERE user_id = $1 AND balance >= $2
       RETURNING balance`,
      [targetId, amount]
    );
  } else if (action === 'definir') {
    result = await pool.query(
      `UPDATE players SET balance = $2
       WHERE user_id = $1 RETURNING balance`,
      [targetId, amount]
    );
  } else {
    throw new Error('Ação inválida.');
  }

  if (!result.rowCount) {
    throw new Error('O jogador não tem dinheiro suficiente.');
  }

  return Number(result.rows[0].balance);
}

async function claimSalary(userId) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players
     SET balance = balance + $2, last_salary_at = NOW()
     WHERE user_id = $1
       AND (
         last_salary_at IS NULL
         OR last_salary_at <= NOW() - INTERVAL '24 hours'
       )
     RETURNING balance`,
    [userId, SALARY_AMOUNT]
  );

  if (!result.rowCount) {
    const data = await getPlayer(userId);
    const next = new Date(
      new Date(data.last_salary_at).getTime() + SALARY_COOLDOWN
    );

    throw new Error(
      `Você já recebeu seu salário. Tente novamente <t:${Math.ceil(next.getTime() / 1000)}:R>.`
    );
  }

  return Number(result.rows[0].balance);
  }
/* =========================
   BUCKSHOT
========================= */

function shuffleChambers(count) {
  const chambers = Array(6).fill(false);

  let placed = 0;
  while (placed < count) {
    const index = Math.floor(Math.random() * 6);

    if (!chambers[index]) {
      chambers[index] = true;
      placed++;
    }
  }

  return chambers;
}

function createCylinder() {
  const count = Math.floor(Math.random() * 6) + 1;

  return {
    bulletCount: count,
    chambers: shuffleChambers(count),
    position: 0,
    manual: false,
  };
}

function buckshotChallengeButtons(id) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`buckshotaccept:${id}`)
        .setLabel('Sim')
        .setStyle(ButtonStyle.Success),

      new ButtonBuilder()
        .setCustomId(`buckshotdecline:${id}`)
        .setLabel('Não')
        .setStyle(ButtonStyle.Danger)
    ),
  ];
}

function buckshotButtons(game) {
  const rows = [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`buckshot:self:${game.id}`)
        .setLabel('Atirar em mim')
        .setStyle(ButtonStyle.Success),

      new ButtonBuilder()
        .setCustomId(`buckshot:opponent:${game.id}`)
        .setLabel('Atirar no oponente')
        .setStyle(ButtonStyle.Danger)
    ),
  ];

  if (!game.specialFiveUsed) {
    rows.push(
      new ActionRowBuilder().addComponents(
        new ButtonBuilder()
          .setCustomId(`buckshot:five:${game.id}`)
          .setLabel('Escolher 5 balas')
          .setStyle(ButtonStyle.Primary)
      )
    );
  }

  return rows;
}

async function reserveBuckshotMoney(player1, player2, amount) {
  const db = await pool.connect();

  try {
    await db.query('BEGIN');

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [player1]
    );

    await db.query(
      'INSERT INTO players (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING',
      [player2]
    );

    const ids = [player1, player2].sort();

    const first = await db.query(
      'SELECT balance FROM players WHERE user_id = $1 FOR UPDATE',
      [ids[0]]
    );

    const second = await db.query(
      'SELECT balance FROM players WHERE user_id = $1 FOR UPDATE',
      [ids[1]]
    );

    const balances = new Map([
      [ids[0], Number(first.rows[0].balance)],
      [ids[1], Number(second.rows[0].balance)],
    ]);

    if (balances.get(player1) < amount) {
      throw new Error('O desafiante não tem dinheiro suficiente.');
    }

    if (balances.get(player2) < amount) {
      throw new Error('O jogador desafiado não tem dinheiro suficiente.');
    }

    await db.query(
      'UPDATE players SET balance = balance - $2 WHERE user_id = $1',
      [player1, amount]
    );

    await db.query(
      'UPDATE players SET balance = balance - $2 WHERE user_id = $1',
      [player2, amount]
    );

    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

async function payBuckshotWinner(winnerId, amount) {
  await ensurePlayer(winnerId);

  await pool.query(
    'UPDATE players SET balance = balance + $2 WHERE user_id = $1',
    [winnerId, amount]
  );

  const player = await getPlayer(winnerId);
  return Number(player.balance);
}

function releaseBuckshot(game) {
  if (!game) return;

  game.phase = 'done';
  buckshotGames.delete(game.id);
  playersInBuckshot.delete(game.player1);
  playersInBuckshot.delete(game.player2);
}

async function finishBuckshot(game, winnerId, loserId, reason) {
  if (!game || game.phase === 'done' || game.phase === 'resolving') {
    return;
  }

  game.phase = 'resolving';

  try {
    const normalPrize = game.bet * 2;
    const doubled = game.doubleRewardEligible.has(winnerId);
    const finalPrize = doubled ? normalPrize * 2 : normalPrize;

    const balance = await payBuckshotWinner(winnerId, finalPrize);

    await game.message.edit({
      content:
        `💥 **FIM DA PARTIDA BUCKSHOT!**\n\n` +
        `${reason}\n\n` +
        `🏆 Vencedor: <@${winnerId}>\n` +
        `💀 Perdedor: <@${loserId}>\n` +
        `💰 Aposta total: **R$${normalPrize}**\n` +
        (doubled
          ? `🎉 Recompensa dobrada: **R$${finalPrize}**\n`
          : `💰 Recompensa recebida: **R$${finalPrize}**\n`) +
        `💳 Saldo atual: **R$${balance}**`,
      components: [],
    });
  } catch (error) {
    console.error('Erro ao pagar vencedor do Buckshot:', error);

    await game.message.edit({
      content:
        `🏆 <@${winnerId}> venceu, mas ocorreu um erro ao pagar a recompensa. Avise um administrador.`,
      components: [],
    }).catch(() => {});
  } finally {
    releaseBuckshot(game);
  }
}

function buckshotTurnText(game, extra = '') {
  return (
    `🔫 **BUCKSHOT — Rodada ${game.round}**\n` +
    `É a vez de <@${game.turn}>!\n` +
    `💰 Aposta total: **R$${game.bet * 2}**\n` +
    `🔄 Quantidade de balas: aleatória e secreta.\n` +
    (game.specialFiveUsed
      ? '5️⃣ A opção especial de 5 balas já foi usada nesta partida.\n'
      : '5️⃣ A opção especial de 5 balas ainda está disponível.\n') +
    extra
  );
}

function nextBuckshotRound(game) {
  game.round++;
  game.cylinder = createCylinder();
  game.opponentShotsThisRound.clear();
}

async function shootBuckshot(game, shooterId, targetType, manualFive = false) {
  if (!game || game.phase !== 'playing') {
    throw new Error('Essa partida já terminou.');
  }

  if (game.turn !== shooterId) {
    throw new Error('Não é sua vez de jogar.');
  }

  if (manualFive) {
    if (game.specialFiveUsed) {
      throw new Error('A opção de 5 balas já foi usada nesta partida.');
    }

    game.specialFiveUsed = true;
    game.cylinder = {
      bulletCount: 5,
      chambers: shuffleChambers(5),
      position: 0,
      manual: true,
    };

    targetType = 'self';
  }

  if (targetType === 'opponent') {
    if (game.opponentShotsThisRound.has(shooterId)) {
      throw new Error(
        'Você já atirou no oponente nesta rodada. Só poderá fazer isso novamente na próxima rodada.'
      );
    }

    game.opponentShotsThisRound.add(shooterId);
  }

  const targetId = targetType === 'self'
    ? shooterId
    : shooterId === game.player1
      ? game.player2
      : game.player1;

  const cylinder = game.cylinder;
  const randomFive = cylinder.bulletCount === 5 && !cylinder.manual;
  const isFive = cylinder.bulletCount === 5;

  const bulletFired = cylinder.chambers[cylinder.position];
  cylinder.position++;

  let message =
    `🔫 <@${shooterId}> atirou ${
      targetType === 'self' ? 'em si mesmo' : `em <@${targetId}>`
    }!\n`;

  if (bulletFired) {
    await markDead(game.guildId, targetId, targetId === shooterId ? null : shooterId);

    const winnerId = targetId === shooterId
      ? (shooterId === game.player1 ? game.player2 : game.player1)
      : shooterId;

    await finishBuckshot(
      game,
      winnerId,
      targetId,
      `💥 O disparo acertou <@${targetId}>!`
    );

    return;
  }

  message += '💨 **Clique!** Você sobreviveu ao disparo.\n';

  if (targetType === 'self' && isFive) {
    game.doubleRewardEligible.add(shooterId);

    if (randomFive) {
      message +=
        '🍀 **Você é muito sortudo!** O revólver tinha 5 balas!\n';
    } else {
      message +=
        '🎉 Você sobreviveu ao disparo com 5 balas escolhidas!\n';
    }

    message +=
      '🏆 Se vencer a partida, receberá a recompensa dobrada!\n';
  }

  if (targetType === 'opponent') {
    if (randomFive) {
      message +=
        '🍀 **Você é muito sortudo!** O revólver tinha 5 balas!\n';
    }

    message +=
      `⚠️ Como você atirou no oponente e sobreviveu, agora precisa atirar em si mesmo!\n`;

    const forcedBullet = cylinder.chambers[cylinder.position];
    cylinder.position++;

    message += `🔫 <@${shooterId}> foi obrigado a atirar em si mesmo!\n`;

    if (forcedBullet) {
      await markDead(game.guildId, shooterId);

      const winnerId = shooterId === game.player1
        ? game.player2
        : game.player1;

      await finishBuckshot(
        game,
        winnerId,
        shooterId,
        `💥 O disparo obrigatório acertou <@${shooterId}>!`
      );

      return;
    }

    message += '💨 Você também sobreviveu ao disparo obrigatório.\n';

    if (isFive && randomFive) {
      game.doubleRewardEligible.add(shooterId);

      message +=
        '🍀 **Você é muito sortudo!** O revólver tinha 5 balas!\n' +
        '🏆 Se vencer a partida, receberá a recompensa dobrada!\n';
    } else if (isFive && cylinder.manual) {
      game.doubleRewardEligible.add(shooterId);

      message +=
        '🎉 Você sobreviveu ao disparo com 5 balas escolhidas!\n' +
        '🏆 Se vencer a partida, receberá a recompensa dobrada!\n';
    }
  }

  if (cylinder.position >= 6) {
    nextBuckshotRound(game);
    message += '\n🔄 O revólver foi recarregado para uma nova rodada!';
  }

  game.turn = game.turn === game.player1
    ? game.player2
    : game.player1;

  await game.message.edit({
    content: buckshotTurnText(game, message),
    components: buckshotButtons(game),
  });
}
/* =========================
   MINIGAME /CAOS
========================= */

const CHAOS_EVENTS = [
  {
    name: '☄️ CHUVA DE METEOROS',
    description: 'Meteoros estão caindo por toda a arena!',
    chances: { correr: 0.58, abrigo: 0.90, arriscar: 0.24 },
  },
  {
    name: '🌪️ FURACÃO GIGANTE',
    description: 'Um furacão está varrendo tudo pelo caminho!',
    chances: { correr: 0.90, abrigo: 0.42, arriscar: 0.20 },
  },
  {
    name: '🐔 INVASÃO DE GALINHAS',
    description: 'Uma horda de galinhas furiosas invadiu a arena!',
    chances: { correr: 0.62, abrigo: 0.28, arriscar: 0.84 },
  },
  {
    name: '🧊 TEMPESTADE CONGELANTE',
    description: 'Uma onda de gelo está congelando a arena!',
    chances: { correr: 0.66, abrigo: 0.78, arriscar: 0.22 },
  },
  {
    name: '🏚️ ARENA DESMORONANDO',
    description: 'O chão está rachando e partes da arena estão desabando!',
    chances: { correr: 0.78, abrigo: 0.56, arriscar: 0.32 },
  },
  {
    name: '🔥 CHÃO EM CHAMAS',
    description: 'O chão inteiro começou a pegar fogo!',
    chances: { correr: 0.84, abrigo: 0.48, arriscar: 0.25 },
  },
];

function chaosLobbyText(game) {
  const list = game.players.map((id, i) => `${i + 1}. <@${id}>`).join('\n') || 'Ninguém entrou ainda.';
  return `🌪️ **ARENA DO CAOS — SALA DE ESPERA**\n\n` +
    `O caos está prestes a começar!\n` +
    `👥 **Jogadores: ${game.players.length}/${CHAOS_MAX_PLAYERS}**\n\n` +
    `${list}\n\n` +
    `Use **/caos entrar** para participar. O organizador usa **/caos comecar** quando estiver pronto.\n` +
    `⏱️ Cada rodada terá 20 segundos para escolher uma ação.\n` +
    `🎮 Minigame recreativo: não altera os dados do RPG.`;
}

function chaosRoundText(game, extra = '') {
  const chosen = game.choices.size;
  const total = game.alive.length;
  const waiting = game.alive.filter(id => !game.choices.has(id));
  return `🌪️ **ARENA DO CAOS — RODADA ${game.round}**\n\n` +
    `**${game.event.name}**\n${game.event.description}\n\n` +
    `👥 **Sobreviventes:** ${total}\n` +
    `🗳️ **Escolhas recebidas:** ${chosen}/${total}\n` +
    (waiting.length ? `⏳ Aguardando: ${waiting.map(id => `<@${id}>`).join(', ')}\n\n` : '\n') +
    `Escolha uma ação nos botões abaixo. Você tem **20 segundos**.\n` +
    `🏃 Correr • 🛡️ Procurar abrigo • 🎲 Arriscar` +
    (extra ? `\n\n${extra}` : '');
}

function chaosActionButtons(game, disabled = false) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`caos:run:${game.id}`).setLabel('Correr').setEmoji('🏃').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`caos:shelter:${game.id}`).setLabel('Procurar abrigo').setEmoji('🛡️').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(`caos:risk:${game.id}`).setLabel('Arriscar').setEmoji('🎲').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
  )];
}

function cleanupChaosGame(game) {
  if (game.timer) clearTimeout(game.timer);
  if (game.nextTimer) clearTimeout(game.nextTimer);
  game.timer = null;
  game.nextTimer = null;
  game.phase = 'finished';
  // Só remove a partida atual; não apaga uma partida nova criada depois.
  if (chaosGames.get(game.guildId) === game) chaosGames.delete(game.guildId);
}

async function finishChaosGame(game, winnerId = null, reason = '') {
  if (!game || game.phase === 'finished') return;
  cleanupChaosGame(game);
  const ending = winnerId
    ? `🏆 **<@${winnerId}> venceu a Arena do Caos!**`
    : '💥 **A Arena do Caos terminou sem vencedor!**';
  await game.message.edit({
    content: `🌪️ **FIM DA ARENA DO CAOS**\n\n${ending}${reason ? `\n${reason}` : ''}\n\nA partida acabou. Use **/caos iniciar** para criar outra sala.`,
    components: [],
  }).catch(error => console.error('Erro ao encerrar Arena do Caos:', error));
}

async function resolveChaosRound(game) {
  if (game.phase !== 'choosing') return;
  if (game.timer) clearTimeout(game.timer);
  game.phase = 'resolving';

  const eliminated = [];
  const survivors = [];
  const actionNames = { correr: '🏃 correu', abrigo: '🛡️ procurou abrigo', arriscar: '🎲 decidiu arriscar' };

  for (const playerId of game.alive) {
    // Quem não escolheu dentro do prazo recebe uma ação aleatória.
    let action = game.choices.get(playerId);
    let automatic = false;
    if (!action) {
      action = ['correr', 'abrigo', 'arriscar'][Math.floor(Math.random() * 3)];
      automatic = true;
    }
    const chance = game.event.chances[action] ?? 0.5;
    const survived = Math.random() < chance;
    if (survived) survivors.push(playerId);
    else eliminated.push(playerId);
    game.results.push(`${survived ? '✅' : '💀'} <@${playerId}> ${actionNames[action]}${automatic ? ' *(automático)*' : ''} — ${survived ? 'sobreviveu' : 'foi eliminado'}.`);
  }

  // Evita uma partida terminar de forma frustrante se todos falharem no mesmo evento.
  if (survivors.length === 0 && eliminated.length > 0) {
    const luckyId = eliminated.splice(Math.floor(Math.random() * eliminated.length), 1)[0];
    survivors.push(luckyId);
    game.results.push(`🍀 <@${luckyId}> teve uma sorte absurda e ganhou uma segunda chance!`);
  }

  game.alive = survivors;
  const summary = game.results.join('\n');
  game.results = [];

  if (game.alive.length <= 1) {
    const winnerId = game.alive[0] || null;
    cleanupChaosGame(game);
    await game.message.edit({
      content: `🌪️ **FIM DA ARENA DO CAOS — RODADA ${game.round}**\n**${game.event.name}**\n\n${summary}\n\n${winnerId ? `🏆 **<@${winnerId}> venceu e foi o último sobrevivente!**` : '💥 Ninguém sobreviveu.'}\n\nUse **/caos iniciar** para criar outra sala.`,
      components: [],
    }).catch(error => console.error('Erro ao finalizar rodada do Caos:', error));
    return;
  }

  game.phase = 'between';
  await game.message.edit({
    content: `🌪️ **RESULTADO DA RODADA ${game.round}**\n**${game.event.name}**\n\n${summary}\n\n` +
      `👥 **${game.alive.length} sobreviventes restantes:** ${game.alive.map(id => `<@${id}>`).join(', ')}\n` +
      `⏭️ Próxima rodada em 5 segundos...`,
    components: [],
  }).catch(error => console.error('Erro ao publicar resultado do Caos:', error));

  game.nextTimer = setTimeout(() => startChaosRound(game).catch(error => {
    console.error('Erro ao iniciar próxima rodada do Caos:', error);
    finishChaosGame(game).catch(() => {});
  }), 5000);
}

async function startChaosRound(game) {
  if (game.phase === 'finished' || chaosGames.get(game.guildId) !== game) return;
  if (game.alive.length <= 1) return finishChaosGame(game, game.alive[0] || null);
  game.round += 1;
  game.phase = 'choosing';
  game.choices = new Map();
  game.results = [];
  game.event = CHAOS_EVENTS[Math.floor(Math.random() * CHAOS_EVENTS.length)];
  await game.message.edit({ content: chaosRoundText(game), components: chaosActionButtons(game) });
  game.timer = setTimeout(() => resolveChaosRound(game).catch(error => {
    console.error('Erro ao resolver rodada do Caos:', error);
    finishChaosGame(game).catch(() => {});
  }), CHAOS_TURN_MS);
}

/* =========================
   COMANDOS SLASH
========================= */

const commands = [
  new SlashCommandBuilder()
    .setName('fight')
    .setDescription('Ataca um jogador ou o boss Papai Noel.')
    .addUserOption(o =>
      o.setName('alvo')
        .setDescription('Jogador que será atacado (deixe vazio para atacar o boss).')
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName('vazio')
    .setDescription('Técnica amaldiçoada do Satoro Gojo.')
    .addSubcommand(sub =>
      sub.setName('roxo')
        .setDescription('Usa o Vazio Roxo para eliminar um jogador.')
        .addUserOption(o =>
          o.setName('alvo')
            .setDescription('Jogador que será atingido.')
            .setRequired(true)
        )
    ),

  new SlashCommandBuilder()
    .setName('parry')
    .setDescription('Abre as opções de defesa do combate.'),

  new SlashCommandBuilder()
    .setName('buckshot')
    .setDescription('Desafia alguém para uma partida de Buckshot.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Jogador que receberá o desafio.')
        .setRequired(true)
    )
    .addIntegerOption(o =>
      o.setName('valor')
        .setDescription('Valor que cada jogador vai apostar.')
        .setMinValue(1)
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('assaltar')
    .setDescription('Tenta roubar R$25 de outro jogador.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Jogador que deseja assaltar.')
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('reviver')
    .setDescription('Revive um jogador morto.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Jogador que será revivido.')
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('loja')
    .setDescription('Mostra os itens disponíveis para compra.'),

  new SlashCommandBuilder()
    .setName('inventario')
    .setDescription('Mostra ou utiliza/entrega um item.')
    .addStringOption(o =>
      o.setName('item')
        .setDescription('Item que deseja usar ou entregar.')
        .addChoices(
          { name: 'Poção de cura', value: 'pocao' },
          { name: 'Bomba', value: 'bomba' },
          { name: 'Bengala doce', value: 'bengala' },
          { name: 'Doce', value: 'doce' },
          { name: 'Bengala afiada', value: 'bengala_afiada' },
          { name: 'Gorro do Papai Noel', value: 'gorro' }
        )
    )
    .addUserOption(o =>
      o.setName('dar')
        .setDescription('Pessoa que receberá o item ou será alvo do uso.')
    )
    .addBooleanOption(o =>
      o.setName('usar')
        .setDescription('Usar o item agora em vez de entregar.')
    ),

  new SlashCommandBuilder()
    .setName('pix')
    .setDescription('Transfere dinheiro para outro jogador.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Quem receberá o dinheiro.')
        .setRequired(true)
    )
    .addIntegerOption(o =>
      o.setName('valor')
        .setDescription('Valor em reais.')
        .setMinValue(1)
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('salario')
    .setDescription('Recebe R$50 a cada 24 horas.'),

  new SlashCommandBuilder()
    .setName('convocar')
    .setDescription('Convoca um assassino para eliminar um jogador.')
    .addSubcommand(sub =>
      sub.setName('assassino')
        .setDescription('Cria um contrato de assassinato.')
        .addUserOption(o =>
          o.setName('alvo')
            .setDescription('Jogador que deverá ser eliminado.')
            .setRequired(true)
        )
    ),

  new SlashCommandBuilder()
    .setName('perfil')
    .setDescription('Mostra o perfil de um jogador.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Jogador que deseja consultar.')
    ),

  new SlashCommandBuilder()
    .setName('xp')
    .setDescription('Administrador: dá XP a um jogador.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Quem receberá XP.')
        .setRequired(true)
    )
    .addIntegerOption(o =>
      o.setName('quantidade')
        .setDescription('Quantidade de XP.')
        .setMinValue(1)
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('adm-dinheiro')
    .setDescription('Administrador: controla o dinheiro dos jogadores.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Jogador escolhido.')
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName('acao')
        .setDescription('O que deseja fazer.')
        .setRequired(true)
        .addChoices(
          { name: 'Adicionar', value: 'adicionar' },
          { name: 'Retirar', value: 'retirar' },
          { name: 'Definir saldo', value: 'definir' }
        )
    )
    .addIntegerOption(o =>
      o.setName('valor')
        .setDescription('Quantidade de dinheiro.')
        .setMinValue(0)
        .setRequired(true)
    ),

  new SlashCommandBuilder().setName('invocar-papai-noel').setDescription('Gasta 10 bengalas doces para invocar o Papai Noel.'),
  new SlashCommandBuilder().setName('lanchar').setDescription('Paga R$100 e recupera 50 HP.'),
  new SlashCommandBuilder().setName('beber').setDescription('Paga R$300 e aumenta seu dano em 50% por 3 horas.'),
  new SlashCommandBuilder().setName('se-hospedar').setDescription('Paga R$100 para ficar protegido na hospedagem.'),
  new SlashCommandBuilder().setName('sair').setDescription('Sai da hospedagem e volta a poder lutar.'),
  new SlashCommandBuilder().setName('roubar').setDescription('Participa do evento de roubo de móveis.'),
  new SlashCommandBuilder().setName('item').setDescription('Administrador: entrega itens a um jogador.')
    .addUserOption(o => o.setName('jogador').setDescription('Quem receberá o item.').setRequired(true))
    .addStringOption(o => o.setName('item').setDescription('Item para entregar.').setRequired(true).addChoices(
      {name:'Poção de cura',value:'pocao'},{name:'Bomba',value:'bomba'},{name:'Bengala doce',value:'bengala'},
      {name:'Bengala afiada',value:'bengala_afiada'},{name:'Doce',value:'doce'},{name:'Gorro',value:'gorro'}))
    .addIntegerOption(o => o.setName('quantidade').setDescription('Quantidade.').setMinValue(1).setMaxValue(10000).setRequired(true)),

  new SlashCommandBuilder()
    .setName('atacar')
    .setDescription('Entra numa pegadinha fictícia de torres e roleta da sorte.') ,

  new SlashCommandBuilder()
    .setName('caos')
    .setDescription('Jogue a Arena do Caos com outros membros (minigame recreativo).')
    .addSubcommand(sub => sub.setName('iniciar').setDescription('Cria uma sala para até 10 jogadores.'))
    .addSubcommand(sub => sub.setName('entrar').setDescription('Entra na sala de Caos aberta.'))
    .addSubcommand(sub => sub.setName('sair').setDescription('Sai da sala antes de a partida começar.'))
    .addSubcommand(sub => sub.setName('comecar').setDescription('Inicia a partida (somente quem criou a sala).')),
];

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands.map(c => c.toJSON()) }
  );

  console.log('Comandos registrados no Discord.');
}

client.once('ready', () => {
  console.log(`Bot conectado: ${client.user.tag}`);

  processExpiredAssassinContracts().catch(error =>
    console.error('Erro ao verificar contratos expirados na inicialização:', error)
  );

  setInterval(() => {
    processExpiredAssassinContracts().catch(error => console.error('Erro ao verificar contratos expirados:', error));
  }, 15000);

  setInterval(async () => {
    try {
      const channel = await client.channels.fetch(ROUBAR_CHANNEL_ID);
      if (!channel?.isTextBased()) return;

      robberyEventEndsAt = Date.now() + 60000;

      await channel.send('🚨 **O EVENTO DE ROUBO COMEÇOU!** Use /roubar neste canal. Você tem 1 minuto!');

      if (robberyEventTimer) clearTimeout(robberyEventTimer);

      robberyEventTimer = setTimeout(() => {
        robberyEventEndsAt = 0;
      }, 60000);
    } catch (error) {
      console.error('Erro ao iniciar evento de roubo:', error);
    }
  }, 6 * 60 * 60 * 1000);
});

/* =========================
   INTERAÇÕES
========================= */

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const actor = interaction.user.id;

      if (interaction.commandName === 'atacar') {
        if (!interaction.guild) {
          return interaction.reply({ content: 'Esse comando só pode ser usado dentro do servidor.', ephemeral: true });
        }
        if (interaction.channelId !== ATACAR_CHANNEL_ID) {
          return interaction.reply({ content: '⛔ Esse comando só funciona no canal <#' + ATACAR_CHANNEL_ID + '>.', ephemeral: true });
        }

        const now = Date.now();
        const nextUse = atacarCooldowns.get(actor) || 0;
        if (now < nextUse) {
          const secondsLeft = Math.ceil((nextUse - now) / 1000);
          return interaction.reply({ content: `⏳ Espera **${secondsLeft}s** para usar /atacar novamente.`, ephemeral: true });
        }
        atacarCooldowns.set(actor, now + ATACAR_COOLDOWN_MS);

        const score = atacarScores.get(actor) || { survived: 0, eliminated: 0 };
        const survived = Math.random() < 0.5;
        if (survived) score.survived += 1;
        else score.eliminated += 1;
        atacarScores.set(actor, score);

        const towerArt = '🏢　　　　🏢\n🏢　　　　🏢\n🏢　　　　🏢';
        const outcome = survived
          ? '🍀 **VOCÊ TEVE SORTE!** A pegadinha era de desenho animado e você escapou ileso.'
          : '💥 **AS TORRES DE BLOCOS DESMORONARAM!** Você foi eliminado desta rodada fictícia. 💀';

        return interaction.reply({
          content: `🏙️ **NOVA YORK — TESTE DE SORTE**\n\n${towerArt}\n\n${outcome}\n\n📊 **Seu placar:**\n🍀 Sobreviveu: **${score.survived}** | 💀 Eliminado: **${score.eliminated}**\n\n⏳ Próxima tentativa em 60 segundos.`,
        });
      }

      if (interaction.commandName === 'caos') {
        if (!interaction.guild) {
          return interaction.reply({ content: 'A Arena do Caos só pode ser usada dentro de um servidor.', ephemeral: true });
        }
        const sub = interaction.options.getSubcommand();
        const game = chaosGames.get(interaction.guildId);

        if (sub === 'iniciar') {
          if (game && game.phase !== 'finished') {
            return interaction.reply({ content: 'Já existe uma sala ou partida de Caos neste servidor.', ephemeral: true });
          }
          const newGame = {
            id: String(nextChaosId++), guildId: interaction.guildId, hostId: actor,
            players: [actor], alive: [], choices: new Map(), results: [], round: 0,
            phase: 'lobby', message: null, timer: null, nextTimer: null, event: null,
          };
          chaosGames.set(interaction.guildId, newGame);
          // A sala é uma mensagem normal do canal, separada da resposta efêmera do slash.
          await interaction.reply({ content: '✅ Sala do Caos criada! A mensagem da sala está logo abaixo.', ephemeral: true });
          try {
            newGame.message = await interaction.channel.send({ content: chaosLobbyText(newGame) });
          } catch (error) {
            cleanupChaosGame(newGame);
            console.error('Erro ao criar mensagem da sala do Caos:', error);
            return;
          }
          return;
        }

        if (!game || game.phase === 'finished') {
          return interaction.reply({ content: 'Não existe uma sala de Caos aberta. Use **/caos iniciar**.', ephemeral: true });
        }

        if (sub === 'entrar') {
          if (game.phase !== 'lobby') return interaction.reply({ content: 'A partida já começou. Não é possível entrar agora.', ephemeral: true });
          if (game.players.includes(actor)) return interaction.reply({ content: 'Você já está na sala!', ephemeral: true });
          if (game.players.length >= CHAOS_MAX_PLAYERS) return interaction.reply({ content: 'A sala está cheia! O limite é de 10 jogadores.', ephemeral: true });
          game.players.push(actor);
          try {
            await game.message.edit({ content: chaosLobbyText(game) });
          } catch (error) {
            game.players = game.players.filter(id => id !== actor);
            console.error('Erro ao atualizar sala do Caos após entrada:', error);
            return interaction.reply({ content: 'Não consegui atualizar a mensagem da sala. Tente novamente.', ephemeral: true });
          }
          return interaction.reply({ content: '✅ Você entrou na Arena do Caos!', ephemeral: true });
        }

        if (sub === 'sair') {
          if (!game.players.includes(actor) && !game.alive.includes(actor)) {
            return interaction.reply({ content: 'Você não está participando dessa partida.', ephemeral: true });
          }
          if (game.phase === 'lobby') {
            game.players = game.players.filter(id => id !== actor);
            if (game.players.length === 0) {
              cleanupChaosGame(game);
              await game.message.edit({ content: '🌪️ A sala do Caos foi cancelada porque todos saíram.', components: [] }).catch(() => {});
            } else {
              if (game.hostId === actor) game.hostId = game.players[0];
              await game.message.edit({ content: chaosLobbyText(game) }).catch(error => console.error('Erro ao atualizar sala após saída:', error));
            }
          } else if (game.phase === 'choosing' || game.phase === 'between' || game.phase === 'resolving' || game.phase === 'starting') {
            game.players = game.players.filter(id => id !== actor);
            game.alive = game.alive.filter(id => id !== actor);
            game.choices.delete(actor);
            if (game.alive.length <= 1) {
              await finishChaosGame(game, game.alive[0] || null, 'A partida foi encerrada após um jogador sair.');
            } else if (game.phase === 'choosing' && game.choices.size >= game.alive.length) {
              await resolveChaosRound(game);
            } else if (game.phase === 'choosing') {
              await game.message.edit({ content: chaosRoundText(game, `🚪 <@${actor}> saiu da partida.`), components: chaosActionButtons(game) }).catch(() => {});
            }
          } else {
            return interaction.reply({ content: 'Não foi possível sair neste momento. Tente novamente.', ephemeral: true });
          }
          return interaction.reply({ content: 'Você saiu da Arena do Caos.', ephemeral: true });
        }

        if (sub === 'comecar') {
          if (game.phase !== 'lobby') return interaction.reply({ content: 'Essa partida já começou.', ephemeral: true });
          if (game.hostId !== actor) return interaction.reply({ content: 'Somente quem criou a sala pode iniciar a partida.', ephemeral: true });
          if (game.players.length < 2) return interaction.reply({ content: 'São necessários pelo menos 2 jogadores para começar.', ephemeral: true });
          game.alive = [...game.players];
          game.phase = 'starting';
          await interaction.reply({ content: '🌪️ A Arena do Caos está começando!', ephemeral: true });
          await startChaosRound(game);
          return;
        }
      }

      if (interaction.commandName === 'vazio') {
        if (!interaction.guild) {
          return interaction.reply({ content: 'Esse comando só pode ser usado dentro do servidor.', ephemeral: true });
        }

        const member = await interaction.guild.members.fetch(actor);
        if (!member.roles.cache.has(GOJO_ROLE_ID)) {
          return interaction.reply({ content: '❌ Você precisa do cargo Satoro Gojo para usar o Vazio Roxo.', ephemeral: true });
        }

        const target = interaction.options.getUser('alvo', true);
        if (target.bot || target.id === actor) {
          return interaction.reply({ content: 'Escolha outro jogador como alvo.', ephemeral: true });
        }

        await interaction.deferReply();
        await ensurePlayer(actor);
        await ensurePlayer(target.id);

        const targetBefore = await getPlayer(target.id);
        if (targetBefore.dead || Number(targetBefore.hp) <= 0) {
          return interaction.editReply(`❌ <@${target.id}> já está morto. Escolha um jogador vivo.`);
        }

        await markDead(interaction.guildId, target.id, actor);

        const [actorAfter, targetAfter] = await Promise.all([
          getPlayer(actor),
          getPlayer(target.id),
        ]);

        const resultMessage =
          `**<@${actor}> usou o Vazio Roxo em <@${target.id}>!**\n\n` +
          `🌀 **Quem usou:** <@${actor}> — HP: **${actorAfter.hp}**\n` +
          `💀 **Quem foi atingido:** <@${target.id}> — HP: **${targetAfter.hp}**`;

        return interaction.editReply({ content: resultMessage });
      }

      if (interaction.commandName === 'xp') {
        if (!ADMIN_USER_IDS.includes(actor)) {
          return interaction.reply({
            content: 'Você não tem permissão para usar esse comando.',
            ephemeral: true,
          });
        }

        const target = interaction.options.getUser('jogador');
        const amount = interaction.options.getInteger('quantidade');

        if (target.bot) {
          return interaction.reply({
            content: 'Você não pode dar XP para bots.',
            ephemeral: true,
          });
        }

        const player = await addXP(target.id, amount);

        return interaction.reply({
          content:
            `✨ Você deu **${amount} XP** para <@${target.id}>!\n` +
            `⭐ XP total: **${player.xp}**\n` +
            `🏆 Nível atual: **${player.level}**`,
        });
      }

      if (interaction.commandName === 'adm-dinheiro') {
        if (!ADMIN_USER_IDS.includes(actor)) {
          return interaction.reply({
            content: 'Você não tem permissão para usar esse comando.',
            ephemeral: true,
          });
        }

        const target = interaction.options.getUser('jogador');
        const action = interaction.options.getString('acao');
        const amount = interaction.options.getInteger('valor');

        if (target.bot) {
          return interaction.reply({
            content: 'Você não pode alterar o saldo de bots.',
            ephemeral: true,
          });
        }

        if (action !== 'definir' && amount === 0) {
          return interaction.reply({
            content: 'O valor precisa ser maior que zero.',
            ephemeral: true,
          });
        }

        const balance = await adminMoney(target.id, action, amount);

        return interaction.reply({
          content:
            `💰 Saldo de <@${target.id}> atualizado!\n` +
            `Ação: **${action}**\n` +
            `Valor: **R$${amount}**\n` +
            `Saldo atual: **R$${balance}**`,
        });
      }
            if (interaction.commandName === 'buckshot') {
        const target = interaction.options.getUser('jogador');
        const amount = interaction.options.getInteger('valor');

        if (target.bot || target.id === actor) {
          return interaction.reply({
            content: 'Escolha outro jogador válido.',
            ephemeral: true,
          });
        }

        if (
          await isDead(interaction.guild, actor) ||
          await isDead(interaction.guild, target.id)
        ) {
          return interaction.reply({
            content: 'Jogadores mortos não podem jogar Buckshot.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(actor) ||
          playersInCombat.has(target.id) ||
          playersInBuckshot.has(actor) ||
          playersInBuckshot.has(target.id)
        ) {
          return interaction.reply({
            content: 'Um dos jogadores já está ocupado em outro combate ou partida.',
            ephemeral: true,
          });
        }

        const existing = [...buckshotChallenges.values()].some(c =>
          c.from === actor || c.to === actor ||
          c.from === target.id || c.to === target.id
        );

        if (existing) {
          return interaction.reply({
            content: 'Um dos jogadores já possui um desafio de Buckshot pendente.',
            ephemeral: true,
          });
        }

        const challengeId = String(nextBuckshotId++);

        const challenge = {
          id: challengeId,
          from: actor,
          to: target.id,
          bet: amount,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          message: null,
        };

        buckshotChallenges.set(challengeId, challenge);

        await interaction.reply({
          content:
            `🔫 <@${actor}> desafiou <@${target.id}> para Buckshot!\n` +
            `💰 Cada jogador apostará **R$${amount}**.\n` +
            `🏆 O vencedor receberá **R$${amount * 2}** (antes de possíveis bônus).\n` +
            `<@${target.id}>, você aceita?`,
          components: buckshotChallengeButtons(challengeId),
        });

        challenge.message = await interaction.fetchReply();

        return;
      }

      if (interaction.commandName === 'assaltar') {
        const target = interaction.options.getUser('jogador');

        if (target.bot || target.id === actor) {
          return interaction.reply({
            content: 'Você precisa escolher outro jogador válido.',
            ephemeral: true,
          });
        }

        if (await isDead(interaction.guild, actor)) {
          return interaction.reply({
            content: 'Jogadores mortos não podem assaltar.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(actor) ||
          playersInBuckshot.has(actor)
        ) {
          return interaction.reply({
            content: 'Você não pode assaltar enquanto estiver em combate.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(target.id) ||
          playersInBuckshot.has(target.id)
        ) {
          return interaction.reply({
            content: 'Você não pode assaltar alguém que está em combate.',
            ephemeral: true,
          });
        }

        if (await isDead(interaction.guild, target.id)) {
          return interaction.reply({
            content: 'Você não pode assaltar um jogador morto.',
            ephemeral: true,
          });
        }

        const success = Math.random() < 0.5;

        if (success) {
          const result = await stealMoney(target.id, ASSAULT_AMOUNT);

          if (!result.success) {
            return interaction.reply({
              content:
                `⚠️ Você conseguiu realizar o assalto, mas <@${target.id}> ` +
                `não tem R$${ASSAULT_AMOUNT} disponíveis para roubar.`,
              ephemeral: true,
            });
          }

          await ensurePlayer(actor);

          await pool.query(
            'UPDATE players SET balance = balance + $2 WHERE user_id = $1',
            [actor, ASSAULT_AMOUNT]
          );

          const thief = await getPlayer(actor);

          return interaction.reply({
            content:
              `💰 Você conseguiu assaltar <@${target.id}>!\n` +
              `Você roubou **R$${ASSAULT_AMOUNT}**.\n` +
              `Seu saldo agora é **R$${Number(thief.balance)}**.`,
            ephemeral: true,
          });
        }

        const failures = await recordAssaultFailure(actor);
        let punishmentMessage = '';

        if (failures >= ASSAULT_FAILURE_LIMIT) {
          try {
            const member = await interaction.guild.members.fetch(actor);

            if (!member.roles.cache.has(THIEF_ROLE_ID)) {
              await member.roles.add(
                THIEF_ROLE_ID,
                'Falhou em três tentativas de assalto'
              );
            }

            punishmentMessage =
              `\n🚔 <@${actor}> falhou ${failures} vezes e recebeu o cargo <@&${THIEF_ROLE_ID}> como punição!`;
          } catch (error) {
            console.error('Erro ao aplicar cargo ladrão:', error);

            punishmentMessage =
              '\n⚠️ Não foi possível aplicar o cargo ladrão. Avise um administrador.';
          }
        }

        return interaction.reply({
          content:
            `🚨 <@${actor}> tentou assaltar <@${target.id}>, mas falhou!\n` +
            `❌ Tentativas fracassadas acumuladas: **${failures}/${ASSAULT_FAILURE_LIMIT}**.` +
            punishmentMessage,
        });
      }

      if (interaction.commandName === 'perfil') {
        await interaction.deferReply();

        const target =
          interaction.options.getUser('jogador') || interaction.user;

        if (target.bot) {
          return interaction.editReply({
            content: 'Perfis de bots não estão disponíveis.',
          });
        }

        const player = await getPlayer(target.id);

        try {
          await syncRankRole(target.id, Number(player.level), interaction.guildId);
        } catch (error) {
          console.error(`Não foi possível sincronizar a patente de ${target.id}:`, error);
        }

        const member = await interaction.guild.members.fetch(target.id);

        const roles = member.roles.cache
          .filter(role => role.id !== interaction.guild.id)
          .sort((a, b) => b.position - a.position)
          .map(role => `<@&${role.id}>`);

        return interaction.editReply({
          content:
            `👤 **PERFIL DE ${target.username}**\n\n` +
            `🏆 **Nível:** ${Number(player.level)}\n` +
            `⭐ **XP:** ${Number(player.xp)}\n` +
            `❤️ **Vida:** ${Number(player.hp)}/${MAX_HP} HP\n` +
            `💰 **Dinheiro:** R$${Number(player.balance)}\n` +
            `🎖️ **Cargos:** ${roles.length ? roles.join(', ') : 'Nenhum cargo'}\n` +
            (player.dead || Number(player.hp) <= 0
              ? '💀 **Status:** Morto'
              : '🟢 **Status:** Vivo'),
        });
      }

      if (interaction.commandName === 'fight') {
        const target = interaction.options.getUser('alvo');

        if (!target) {
          try {
            return await attackSantaBoss(interaction, actor);
          } catch (error) {
            return interaction.reply({
              content: error.message,
              ephemeral: true,
            });
          }
        }

        const defender = target.id;

        if (await isHoused(actor) || await isHoused(defender)) {
          return interaction.reply({
            content: 'Um dos jogadores está hospedado e não pode participar de combates.',
            ephemeral: true,
          });
        }

        if (target.bot || actor === defender) {
          return interaction.reply({
            content: 'Alvo inválido.',
            ephemeral: true,
          });
        }

        if (
          await isDead(interaction.guild, actor) ||
          await isDead(interaction.guild, defender)
        ) {
          return interaction.reply({
            content: 'Jogadores mortos não podem participar de combates.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(actor) ||
          playersInCombat.has(defender) ||
          playersInBuckshot.has(actor) ||
          playersInBuckshot.has(defender)
        ) {
          return interaction.reply({
            content: 'Um dos jogadores já está em combate.',
            ephemeral: true,
          });
        }

        if (isStunned(actor)) {
          return interaction.reply({
            content: 'Você está atordoado e não pode iniciar combate.',
            ephemeral: true,
          });
        }
                const id = String(nextCombatId++);

        const combat = {
          id,
          guildId: interaction.guildId,
          attacker: actor,
          defender,
          phase: 'waiting_parry',
          timer: null,
          message: null,
        };

        combats.set(id, combat);
        playersInCombat.set(actor, id);
        playersInCombat.set(defender, id);

        await interaction.reply({
          content:
            `⚔️ <@${actor}> atacou <@${defender}>!\n` +
            `<@${defender}>, você tem **15 segundos** para usar /parry.\n` +
            'Se não usar, receberá 10 de dano.',
        });

        combat.message = await interaction.fetchReply();

        combat.timer = setTimeout(
          () => finishTimeout(combat, 'waiting_parry'),
          TURN_TIME
        );

        return;
      }

      if (interaction.commandName === 'parry') {
        const id = playersInCombat.get(actor);
        const combat = id ? combats.get(id) : null;

        if (!combat || combat.phase !== 'waiting_parry') {
          return interaction.reply({
            content: 'Você não tem um combate aguardando defesa.',
            ephemeral: true,
          });
        }

        if (combat.defender !== actor) {
          return interaction.reply({
            content: 'Somente o jogador atacado pode se defender.',
            ephemeral: true,
          });
        }

        if (isStunned(actor)) {
          return interaction.reply({
            content: '💫 Você está atordoado e não pode usar /parry.',
            ephemeral: true,
          });
        }

        clearTimeout(combat.timer);
        combat.phase = 'choosing_defense';

        await interaction.reply({
          content: `🛡️ <@${actor}>, escolha sua defesa! Você tem **15 segundos**.`,
          components: defenseButtons(combat.id),
        });

        combat.message = await interaction.fetchReply();

        combat.timer = setTimeout(
          () => finishTimeout(combat, 'choosing_defense'),
          TURN_TIME
        );

        return;
      }

      if (interaction.commandName === 'reviver') {
        const target = interaction.options.getUser('jogador');

        if (interaction.channelId !== CEMETERY_CHANNEL_ID) {
          return interaction.reply({
            content: 'Você só pode usar /reviver no canal cemitério.',
            ephemeral: true,
          });
        }

        if (target.bot || target.id === actor) {
          return interaction.reply({
            content: 'Você não pode reviver esse jogador.',
            ephemeral: true,
          });
        }

        if (await isDead(interaction.guild, actor)) {
          return interaction.reply({
            content: 'Jogadores mortos não podem usar /reviver.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(target.id) ||
          playersInBuckshot.has(target.id)
        ) {
          return interaction.reply({
            content: 'Esse jogador ainda está em combate.',
            ephemeral: true,
          });
        }

        const targetMember = await interaction.guild.members.fetch(target.id);
        const targetPlayer = await getPlayer(target.id);

        if (
          !targetPlayer.dead &&
          Number(targetPlayer.hp) > 0 &&
          !targetMember.roles.cache.has(DEAD_ROLE_ID)
        ) {
          return interaction.reply({
            content: 'Esse jogador não está morto.',
            ephemeral: true,
          });
        }

        await pool.query(
          'UPDATE players SET hp = 10, dead = FALSE WHERE user_id = $1',
          [target.id]
        );

        if (targetMember.roles.cache.has(DEAD_ROLE_ID)) {
          await targetMember.roles.remove(
            DEAD_ROLE_ID,
            'Jogador foi revivido'
          );
        }

        return interaction.reply({
          content:
            `✨ <@${target.id}> foi revivido!\n` +
            `❤️ Vida restaurada: **10/${MAX_HP} HP**.`,
        });
      }

      if (interaction.commandName === 'loja') {
        const player = await getPlayer(actor);

        return interaction.reply({
          content:
            `🛒 **LOJA RPG**\n\n` +
            `🧪 **Poção de cura — R$50**\n${ITEMS.pocao.description}\n\n` +
            `💣 **Bomba — R$40**\n${ITEMS.bomba.description}\n\n` +
            `🍬 **Bengala doce — R$500**\nUse 10 para invocar o Papai Noel.\n\n` +
            `💰 Seu saldo: **R$${Number(player.balance)}**\n` +
            'Escolha um item para comprar:',
          components: shopButtons(),
          ephemeral: true,
        });
      }

      if (interaction.commandName === 'inventario') {
        const itemId = interaction.options.getString('item');
        const target = interaction.options.getUser('dar');
        const useNow = interaction.options.getBoolean('usar') ?? false;

        if (!itemId) {
          const [player, items] = await Promise.all([
            getPlayer(actor),
            getInventory(actor),
          ]);

          const lines = items.length
            ? items.map(row =>
                `• **${ITEMS[row.item_id]?.name ?? row.item_id}**: ${row.quantity}`
              ).join('\n')
            : 'Seu inventário está vazio.';

          return interaction.reply({
            content:
              `🎒 **Seu inventário**\n${lines}\n\n` +
              `❤️ HP: **${Number(player.hp)}/${MAX_HP}**\n` +
              `💰 Saldo: **R$${Number(player.balance)}**\n` +
              `⭐ XP: **${Number(player.xp)}**\n` +
              `🏆 Nível: **${Number(player.level)}**`,
            ephemeral: true,
          });
        }

        if (target?.bot) {
          return interaction.reply({
            content: 'Você não pode entregar ou usar itens em bots.',
            ephemeral: true,
          });
        }

        if (useNow) {
          const targetId = target?.id ?? actor;

          if (await isDead(interaction.guild, targetId)) {
            return interaction.reply({
              content: 'Jogadores mortos não podem receber itens.',
              ephemeral: true,
            });
          }

          const hpNow = await changeItem(
            actor,
            targetId,
            itemId,
            true,
            interaction.guildId
          );

          const item = ITEMS[itemId];

          const effect = item.type === 'defense'
            ? `🎅 <@${targetId}> agora possui o gorro permanente e recebe 30% menos dano.`
            : item.type === 'heal'
              ? `❤️ HP de <@${targetId}>: **${hpNow}/${MAX_HP}**.`
              : `💥 <@${targetId}> recebeu ${item.amount} de dano. ❤️ HP: **${hpNow}/${MAX_HP}**.`;

          return interaction.reply({
            content: `✅ ${item.name} utilizado!\n${effect}`,
          });
        }

        if (target) {
          await changeItem(
            actor,
            target.id,
            itemId,
            false,
            interaction.guildId
          );

          return interaction.reply({
            content: `🎁 Você entregou **${ITEMS[itemId].name}** para <@${target.id}>.`,
          });
        }

        return interaction.reply({
          content:
            'Para usar o item, marque **usar:true**. ' +
            'Para entregar, escolha alguém em **dar**. ' +
            'Para ver sua mochila, use /inventario sem item.',
          ephemeral: true,
        });
      }

      if (interaction.commandName === 'pix') {
        const target = interaction.options.getUser('jogador');
        const amount = interaction.options.getInteger('valor');

        if (target.bot || target.id === actor) {
          return interaction.reply({
            content: 'Escolha outro jogador válido para receber o Pix.',
            ephemeral: true,
          });
        }

        await transferMoney(actor, target.id, amount);

        return interaction.reply({
          content:
            `💸 <@${actor}> transferiu **R$${amount}** para <@${target.id}>.`,
        });
      }
            if (interaction.commandName === 'convocar') {
        const subcommand = interaction.options.getSubcommand();

        if (subcommand !== 'assassino') {
          return interaction.reply({
            content: 'Subcomando inválido.',
            ephemeral: true,
          });
        }

        const target = interaction.options.getUser('alvo');

        if (!target || target.bot || target.id === actor) {
          return interaction.reply({
            content: 'Escolha outro jogador válido. Você não pode contratar um assassino para eliminar a si mesmo.',
            ephemeral: true,
          });
        }

        if (await isDead(interaction.guild, actor)) {
          return interaction.reply({
            content: 'Jogadores mortos não podem criar contratos.',
            ephemeral: true,
          });
        }

        if (await isDead(interaction.guild, target.id)) {
          return interaction.reply({
            content: 'Você não pode contratar um assassino para eliminar alguém que já está morto.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(actor) ||
          playersInBuckshot.has(actor) ||
          playersInCombat.has(target.id) ||
          playersInBuckshot.has(target.id)
        ) {
          return interaction.reply({
            content: 'Você ou o alvo está ocupado em um combate ou partida de Buckshot.',
            ephemeral: true,
          });
        }

        const targetPlayer = await getPlayer(target.id);
        const price = getAssassinPrice(Number(targetPlayer.level));

        let contractId;
        try {
          contractId = await createAssassinContract(
            interaction.guildId,
            actor,
            target.id,
            price
          );
        } catch (error) {
          return interaction.reply({
            content: error.message || 'Não foi possível criar o contrato.',
            ephemeral: true,
          });
        }

        try {
          await interaction.reply({
            content:
              `🗡️ **NOVO CONTRATO DE ASSASSINATO**\n\n` +
              `👤 Contratante: <@${actor}>\n` +
              `🎯 Alvo: <@${target.id}>\n` +
              `🏆 Nível do alvo: **${Number(targetPlayer.level)}**\n` +
              `💰 Preço reservado: **R$${price}**\n\n` +
              `<@&${ASSASSIN_ROLE_ID}> — um assassino pode aceitar ou recusar. ` +
              `Depois de aceitar, terá **1 hora** para eliminar o alvo.`,
            components: assassinButtons(contractId),
          });

          const message = await interaction.fetchReply();

          await pool.query(
            `UPDATE assassin_contracts SET channel_id = $2, message_id = $3
             WHERE id = $1`,
            [contractId, interaction.channelId, message.id]
          );
        } catch (error) {
          await refundPendingAssassinContract(contractId).catch(err =>
            console.error('Erro ao devolver valor de contrato não publicado:', err)
          );
          throw error;
        }

        return;
      }

      if (interaction.commandName === 'invocar-papai-noel') {
        if (santaBoss && santaBoss.hp > 0) {
          return interaction.reply({
            content: 'O Papai Noel já está ativo!',
            ephemeral: true,
          });
        }

        const db = await pool.connect();

        try {
          await db.query('BEGIN');

          const r = await db.query(
            `SELECT quantity FROM inventory WHERE user_id=$1 AND item_id='bengala' FOR UPDATE`,
            [actor]
          );

          if (!r.rowCount || Number(r.rows[0].quantity) < 10) {
            throw new Error('Você precisa ter 10 bengalas doces no inventário.');
          }

          await db.query(
            `UPDATE inventory SET quantity=quantity-10 WHERE user_id=$1 AND item_id='bengala'`,
            [actor]
          );

          await db.query(
            `DELETE FROM inventory WHERE user_id=$1 AND item_id='bengala' AND quantity<=0`,
            [actor]
          );

          await db.query('COMMIT');
        } catch (e) {
          await db.query('ROLLBACK').catch(() => {});
          db.release();

          return interaction.reply({
            content: e.message,
            ephemeral: true,
          });
        }

        db.release();

        santaBoss = {
          hp: BOSS_MAX_HP,
          lastHit: null,
          participants: new Set(),
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          stunnedUntil: 0,
        };
        scheduleSantaBossAttack();

        return interaction.reply({
          content: `🎅 **PAPAI NOEL INVOCADO!** <@${actor}> gastou 10 bengalas doces.
❤️ Vida do boss: **${BOSS_MAX_HP} HP**.
⚔️ Todos podem usar /fight sem escolher alvo para atacar!`,
        });
      }

      if (interaction.commandName === 'lanchar') {
        if (interaction.channelId !== LANCHONETE_CHANNEL_ID) {
          return interaction.reply({
            content: 'Use /lanchar somente no canal da lanchonete.',
            ephemeral: true,
          });
        }

        const db = await pool.connect();

        try {
          await db.query('BEGIN');
          await ensurePlayer(actor);

          const r = await db.query(
            'SELECT balance,hp,dead FROM players WHERE user_id=$1 FOR UPDATE',
            [actor]
          );

          if (r.rows[0].dead || Number(r.rows[0].hp) <= 0) {
            throw new Error('Jogadores mortos não podem lanchar.');
          }

          if (Number(r.rows[0].hp) >= MAX_HP) {
            throw new Error('Sua vida já está cheia.');
          }

          if (Number(r.rows[0].balance) < 100) {
            throw new Error('Você precisa de R$100.');
          }

          const hp = Math.min(MAX_HP, Number(r.rows[0].hp) + 50);

          await db.query(
            'UPDATE players SET balance=balance-100,hp=$2 WHERE user_id=$1',
            [actor, hp]
          );

          await db.query('COMMIT');

          return interaction.reply({
            content: `🍔 Você comprou um lanche por R$100 e recuperou vida. HP: **${hp}/${MAX_HP}**.`,
          });
        } catch (e) {
          await db.query('ROLLBACK').catch(() => {});

          return interaction.reply({
            content: e.message,
            ephemeral: true,
          });
        } finally {
          db.release();
        }
      }

      if (interaction.commandName === 'beber') {
        if (interaction.channelId !== BEBIDA_CHANNEL_ID) {
          return interaction.reply({
            content: 'Use /beber somente no canal de bebidas.',
            ephemeral: true,
          });
        }

        const db = await pool.connect();

        try {
          await db.query('BEGIN');
          await ensurePlayer(actor);

          const r = await db.query(
            'SELECT balance,dead,hp FROM players WHERE user_id=$1 FOR UPDATE',
            [actor]
          );

          if (r.rows[0].dead || Number(r.rows[0].hp) <= 0) {
            throw new Error('Jogadores mortos não podem beber.');
          }

          if (Number(r.rows[0].balance) < 300) {
            throw new Error('Você precisa de R$300.');
          }

          await db.query(
            'UPDATE players SET balance=balance-300 WHERE user_id=$1',
            [actor]
          );

          await db.query(
            `INSERT INTO damage_buffs(user_id,expires_at)
             VALUES($1,NOW()+INTERVAL '3 hours')
             ON CONFLICT(user_id)
             DO UPDATE SET expires_at=NOW()+INTERVAL '3 hours'`,
            [actor]
          );

          await db.query('COMMIT');

          return interaction.reply({
            content: '🥤 Você pagou R$300. Seu dano aumentou em **50% por 3 horas**.',
          });
        } catch (e) {
          await db.query('ROLLBACK').catch(() => {});

          return interaction.reply({
            content: e.message,
            ephemeral: true,
          });
        } finally {
          db.release();
        }
      }

      if (interaction.commandName === 'se-hospedar') {
        if (interaction.channelId !== HOSPEDAGEM_CHANNEL_ID) {
          return interaction.reply({
            content: 'Use /se-hospedar somente no canal de hospedagem.',
            ephemeral: true,
          });
        }

        if (playersInCombat.has(actor) || playersInBuckshot.has(actor)) {
          return interaction.reply({
            content: 'Você não pode se hospedar enquanto estiver em combate.',
            ephemeral: true,
          });
        }

        const db = await pool.connect();

        try {
          await db.query('BEGIN');
          await ensurePlayer(actor);

          const r = await db.query(
            'SELECT balance,dead,hp FROM players WHERE user_id=$1 FOR UPDATE',
            [actor]
          );

          if (r.rows[0].dead || Number(r.rows[0].hp) <= 0) {
            throw new Error('Jogadores mortos não podem se hospedar.');
          }

          if (Number(r.rows[0].balance) < 100) {
            throw new Error('Você precisa de R$100.');
          }

          const exists = await db.query(
            'SELECT 1 FROM safe_rooms WHERE user_id=$1',
            [actor]
          );

          if (exists.rowCount) {
            throw new Error('Você já está hospedado.');
          }

          await db.query(
            'UPDATE players SET balance=balance-100 WHERE user_id=$1',
            [actor]
          );

          await db.query(
            'INSERT INTO safe_rooms(user_id) VALUES($1)',
            [actor]
          );

          await db.query('COMMIT');

          return interaction.reply({
            content: '🏨 Você pagou R$100 e está hospedado. Enquanto estiver aqui, não pode atacar nem receber dano. Use /sair para sair.',
          });
        } catch (e) {
          await db.query('ROLLBACK').catch(() => {});

          return interaction.reply({
            content: e.message,
            ephemeral: true,
          });
        } finally {
          db.release();
        }
      }

      if (interaction.commandName === 'sair') {
        if (interaction.channelId !== HOSPEDAGEM_CHANNEL_ID) {
          return interaction.reply({
            content: 'Use /sair somente no canal de hospedagem.',
            ephemeral: true,
          });
        }

        const r = await pool.query(
          'DELETE FROM safe_rooms WHERE user_id=$1',
          [actor]
        );

        return interaction.reply({
          content: r.rowCount
            ? '🚪 Você saiu da hospedagem. Agora pode voltar a lutar.'
            : 'Você não está hospedado.',
        });
      }

      if (interaction.commandName === 'roubar') {
        if (interaction.channelId !== ROUBAR_CHANNEL_ID) {
          return interaction.reply({
            content: 'Use /roubar somente no canal do evento.',
            ephemeral: true,
          });
        }

        if (Date.now() > robberyEventEndsAt) {
          return interaction.reply({
            content: 'Não há evento de roubo ativo neste momento.',
            ephemeral: true,
          });
        }

        const now = Date.now();
        const nextRobberyAt = robberyPlayerCooldowns.get(actor) || 0;
        if (now < nextRobberyAt) {
          const secondsLeft = Math.ceil((nextRobberyAt - now) / 1000);
          return interaction.reply({
            content: `⏳ Você precisa esperar **${secondsLeft} segundo(s)** para roubar outro móvel.`,
            ephemeral: true,
          });
        }

        // Cada jogador pode roubar apenas um móvel a cada 10 segundos.
        robberyPlayerCooldowns.set(actor, now + 10000);

        const rolls = Math.random() * 100;
        let object;
        let value;

        if (rolls < 50) {
          object = 'cadeira';
          value = 10;
        } else if (rolls < 70) {
          object = 'mesa';
          value = 100;
        } else if (rolls < 95) {
          object = 'pia';
          value = 80;
        } else {
          object = 'geladeira';
          value = 500;
        }

        await ensurePlayer(actor);

        await pool.query(
          'UPDATE players SET balance=balance+$2 WHERE user_id=$1',
          [actor, value]
        );

        return interaction.reply({
          content: `🪑 Você roubou uma **${object}** e recebeu **R$${value}** diretamente no saldo!`,
        });
      }

      if (interaction.commandName === 'item') {
        if (!ADMIN_USER_IDS.includes(actor)) {
          return interaction.reply({
            content: 'Você não tem permissão para usar esse comando.',
            ephemeral: true,
          });
        }

        const target = interaction.options.getUser('jogador');
        const itemId = interaction.options.getString('item');
        const quantity = interaction.options.getInteger('quantidade');

        if (target.bot) {
          return interaction.reply({
            content: 'Não é possível entregar itens a bots.',
            ephemeral: true,
          });
        }

        await ensurePlayer(target.id);

        await pool.query(
          `INSERT INTO inventory(user_id,item_id,quantity)
           VALUES($1,$2,$3)
           ON CONFLICT(user_id,item_id)
           DO UPDATE SET quantity=inventory.quantity+EXCLUDED.quantity`,
          [target.id, itemId, quantity]
        );

        return interaction.reply({
          content: `🎁 Entreguei **${quantity}x ${ITEMS[itemId].name}** para <@${target.id}>.`,
        });
      }

      if (interaction.commandName === 'salario') {
        const balance = await claimSalary(actor);

        return interaction.reply({
          content:
            `💰 Você recebeu seu salário de **R$${SALARY_AMOUNT}**!\n` +
            `Saldo atual: **R$${balance}**.`,
        });
      }
    }

    /* BOTÕES */

    if (interaction.isButton()) {
      const customId = interaction.customId;

      if (customId.startsWith('caos:')) {
        const [, action, gameId] = customId.split(':');
        const game = chaosGames.get(interaction.guildId);
        if (!game || game.id !== gameId || game.phase !== 'choosing') {
          return interaction.reply({ content: 'Essa rodada do Caos já terminou.', ephemeral: true });
        }
        const playerId = interaction.user.id;
        if (!game.alive.includes(playerId)) {
          return interaction.reply({ content: 'Você não está participando desta partida.', ephemeral: true });
        }
        if (game.choices.has(playerId)) {
          return interaction.reply({ content: 'Você já escolheu sua ação nesta rodada!', ephemeral: true });
        }
        const actionMap = { run: 'correr', shelter: 'abrigo', risk: 'arriscar' };
        const chosenAction = actionMap[action];
        if (!chosenAction) return interaction.reply({ content: 'Ação inválida.', ephemeral: true });
        game.choices.set(playerId, chosenAction);
        await interaction.update({ content: chaosRoundText(game, `✅ <@${playerId}> escolheu sua ação.`), components: chaosActionButtons(game) });
        if (game.choices.size >= game.alive.length) {
          await resolveChaosRound(game);
        }
        return;
      }

      if (customId.startsWith('assassin:')) {
        const [, action, contractId] = customId.split(':');

        let assassinMember;
        try {
          assassinMember = await interaction.guild.members.fetch(interaction.user.id);
        } catch {
          return interaction.reply({
            content: 'Não foi possível verificar seu cargo.',
            ephemeral: true,
          });
        }

        if (!assassinMember.roles.cache.has(ASSASSIN_ROLE_ID)) {
          return interaction.reply({
            content: 'Somente quem possui o cargo de assassino pode responder a esse contrato.',
            ephemeral: true,
          });
        }

        if (action === 'accept') {
          if (
            await isDead(interaction.guild, interaction.user.id) ||
            playersInCombat.has(interaction.user.id) ||
            playersInBuckshot.has(interaction.user.id)
          ) {
            return interaction.reply({
              content: 'Você precisa estar vivo e fora de combates para aceitar um contrato.',
              ephemeral: true,
            });
          }

          try {
            const accepted = await acceptAssassinContract(contractId, interaction.user.id);

            if (accepted.cancelled) {
              return interaction.update({
                content: '❌ O contrato foi cancelado porque o alvo já estava morto. O dinheiro foi devolvido ao contratante.',
                components: [],
              });
            }

            const deadlineUnix = Math.floor(new Date(accepted.deadline).getTime() / 1000);

            return interaction.update({
              content:
                `🗡️ **CONTRATO ACEITO!**\n\n` +
                `👤 Assassino: <@${interaction.user.id}>\n` +
                `🎯 Alvo: <@${accepted.targetId}>\n` +
                `⏳ Prazo final: <t:${deadlineUnix}:F> (<t:${deadlineUnix}:R>)\n` +
                `💰 Recompensa: será paga após a eliminação dentro do prazo.`,
              components: [],
            });
          } catch (error) {
            return interaction.reply({
              content: error.message || 'Não foi possível aceitar o contrato.',
              ephemeral: true,
            });
          }
        }

        if (action === 'refuse') {
          try {
            const result = await refundPendingAssassinContract(contractId);

            if (!result) {
              return interaction.reply({
                content: 'Esse contrato já foi respondido ou não está mais disponível.',
                ephemeral: true,
              });
            }

            return interaction.update({
              content:
                `❌ <@${interaction.user.id}> recusou o contrato.\n` +
                `💰 O valor reservado foi devolvido integralmente ao contratante.`,
              components: [],
            });
          } catch (error) {
            return interaction.reply({
              content: error.message || 'Não foi possível recusar o contrato.',
              ephemeral: true,
            });
          }
        }

        return interaction.reply({
          content: 'Ação de contrato inválida.',
          ephemeral: true,
        });
      }

      if (customId.startsWith('buckshotaccept:')) {
        const id = customId.split(':')[1];
        const challenge = buckshotChallenges.get(id);

        if (!challenge) {
          return interaction.reply({
            content: 'Esse desafio não está mais disponível.',
            ephemeral: true,
          });
        }

        if (interaction.user.id !== challenge.to) {
          return interaction.reply({
            content: 'Somente a pessoa desafiada pode aceitar.',
            ephemeral: true,
          });
        }

        if (
          playersInCombat.has(challenge.from) ||
          playersInCombat.has(challenge.to) ||
          playersInBuckshot.has(challenge.from) ||
          playersInBuckshot.has(challenge.to)
        ) {
          buckshotChallenges.delete(id);

          return interaction.update({
            content: 'O desafio foi cancelado porque um dos jogadores entrou em outro combate.',
            components: [],
          });
        }

        if (
          await isDead(interaction.guild, challenge.from) ||
          await isDead(interaction.guild, challenge.to)
        ) {
          buckshotChallenges.delete(id);

          return interaction.update({
            content: 'O desafio foi cancelado porque um dos jogadores está morto.',
            components: [],
          });
        }

        try {
          await reserveBuckshotMoney(
            challenge.from,
            challenge.to,
            challenge.bet
          );
        } catch (error) {
          buckshotChallenges.delete(id);

          return interaction.update({
            content: `❌ Partida cancelada: ${error.message}`,
            components: [],
          });
        }

        buckshotChallenges.delete(id);

        const game = {
          id,
          guildId: challenge.guildId,
          player1: challenge.from,
          player2: challenge.to,
          turn: challenge.from,
          bet: challenge.bet,
          round: 1,
          phase: 'playing',
          specialFiveUsed: false,
          doubleRewardEligible: new Set(),
          opponentShotsThisRound: new Set(),
          cylinder: createCylinder(),
          message: null,
        };

        buckshotGames.set(id, game);
        playersInBuckshot.set(game.player1, id);
        playersInBuckshot.set(game.player2, id);

        await interaction.update({
          content:
            `🔫 **PARTIDA BUCKSHOT INICIADA!**\n\n` +
            `<@${game.player1}> contra <@${game.player2}>.\n` +
            `💰 Cada jogador apostou **R$${game.bet}**.\n` +
            `🏆 O vencedor recebe **R$${game.bet * 2}**, podendo ganhar o dobro por sobreviver a 5 balas atirando em si mesmo.\n` +
            `🎮 Quem desafiou começa: <@${game.turn}>!`,
          components: [],
        });

        game.message = await interaction.fetchReply();

        await game.message.edit({
          content: buckshotTurnText(game),
          components: buckshotButtons(game),
        });

        return;
      }

      if (customId.startsWith('buckshotdecline:')) {
        const id = customId.split(':')[1];
        const challenge = buckshotChallenges.get(id);

        if (!challenge) {
          return interaction.reply({
            content: 'Esse desafio não está mais disponível.',
            ephemeral: true,
          });
        }

        if (interaction.user.id !== challenge.to) {
          return interaction.reply({
            content: 'Somente a pessoa desafiada pode recusar.',
            ephemeral: true,
          });
        }

        buckshotChallenges.delete(id);

        return interaction.update({
          content: `❌ <@${challenge.to}> recusou o desafio de <@${challenge.from}>. Nenhum dinheiro foi retirado.`,
          components: [],
        });
      }

      if (customId.startsWith('buckshot:')) {
        const [, action, id] = customId.split(':');
        const game = buckshotGames.get(id);

        if (!game || game.phase !== 'playing') {
          return interaction.reply({
            content: 'Essa partida já terminou.',
            ephemeral: true,
          });
        }

        if (
          interaction.user.id !== game.player1 &&
          interaction.user.id !== game.player2
        ) {
          return interaction.reply({
            content: 'Você não participa dessa partida.',
            ephemeral: true,
          });
        }

        if (interaction.user.id !== game.turn) {
          return interaction.reply({
            content: 'Ainda não é sua vez.',
            ephemeral: true,
          });
        }

        await interaction.deferUpdate();

        try {
          if (action === 'self') {
            await shootBuckshot(game, interaction.user.id, 'self');
          } else if (action === 'opponent') {
            await shootBuckshot(game, interaction.user.id, 'opponent');
          } else if (action === 'five') {
            await shootBuckshot(game, interaction.user.id, 'self', true);
          } else {
            await interaction.followUp({
              content: 'Ação inválida.',
              ephemeral: true,
            });
          }
        } catch (error) {
          await interaction.followUp({
            content: error.message || 'Não foi possível realizar o disparo.',
            ephemeral: true,
          });
        }

        return;
      }
            if (customId.startsWith('loja:comprar:')) {
        const itemId = customId.split(':')[2];

        try {
          await buyItem(interaction.user.id, itemId);

          const player = await getPlayer(interaction.user.id);

          await interaction.reply({
            content:
              `✅ Você comprou **${ITEMS[itemId].name}**!\n` +
              `💰 Saldo restante: **R$${Number(player.balance)}**.`,
            ephemeral: true,
          });
        } catch (error) {
          await interaction.reply({
            content: error.message || 'Não foi possível concluir a compra.',
            ephemeral: true,
          });
        }

        return;
      }

      if (customId.startsWith('santadef:')) {
        const [, defense, id] = customId.split(':');
        const attack = santaBossAttacks.get(id);

        if (!attack) {
          return interaction.reply({ content: 'Esse ataque do Papai Noel já terminou.', ephemeral: true });
        }
        if (!['parry', 'escudo', 'esquiva'].includes(defense)) {
          return interaction.reply({ content: 'Defesa inválida.', ephemeral: true });
        }
        if (!attack.targets.includes(interaction.user.id)) {
          return interaction.reply({ content: 'Você não é um dos alvos desse ataque.', ephemeral: true });
        }
        if (attack.responses.has(interaction.user.id)) {
          return interaction.reply({ content: 'Você já escolheu sua defesa!', ephemeral: true });
        }
        if (defense === 'parry' && isStunned(interaction.user.id)) {
          return interaction.reply({ content: '💫 Você está atordoado e não pode usar Parry.', ephemeral: true });
        }

        attack.responses.set(interaction.user.id, defense);
        await interaction.reply({ content: `🛡️ Você escolheu **${defense}**!`, ephemeral: true });

        if (attack.responses.size >= attack.targets.length) {
          await resolveSantaBossAttack(id);
        }
        return;
      }

      if (!customId.startsWith('defesa:')) return;

      const [, defense, id] = customId.split(':');
      const combat = combats.get(id);

      if (
        !combat ||
        combat.phase !== 'choosing_defense' ||
        combat.guildId !== interaction.guildId
      ) {
        return interaction.reply({
          content: 'Esse combate já terminou.',
          ephemeral: true,
        });
      }

      if (interaction.user.id !== combat.defender) {
        return interaction.reply({
          content: 'Somente o jogador atacado pode escolher a defesa.',
          ephemeral: true,
        });
      }

      if (!['parry', 'escudo', 'esquiva'].includes(defense)) {
        return interaction.reply({
          content: 'Defesa inválida.',
          ephemeral: true,
        });
      }

      if (defense === 'parry' && isStunned(interaction.user.id)) {
        return interaction.reply({
          content: '💫 Você está atordoado e não pode usar Parry.',
          ephemeral: true,
        });
      }

      combat.phase = 'resolving';
      clearTimeout(combat.timer);

      await interaction.deferUpdate();

      try {
        const attacker = combat.attacker;
        const defender = combat.defender;
        const roll = Math.floor(Math.random() * 100) + 1;

        let defenderDamage = 0;
        let attackerDamage = 0;
        let result = '';
        let stunnedAttacker = false;

        if (defense === 'parry') {
          if (roll <= 34) {
            attackerDamage = 5;
            result = '🟢 Parry bem-sucedido! Dano anulado e 5 de dano refletido.';
          } else if (roll <= 67) {
            defenderDamage = 5;
            result = '🟡 Parry mal sucedido! Você recebeu 5 de dano.';
          } else {
            defenderDamage = 15;
            result = '🔴 Parry falhou! Você recebeu 15 de dano.';
          }
        } else if (defense === 'escudo') {
          if (roll <= 50) {
            result = '🟢 Escudo bem-sucedido! Ataque bloqueado.';

            if (Math.random() < 0.20) {
              stunned.set(attacker, Date.now() + 30000);
              stunnedAttacker = true;
            }
          } else {
            defenderDamage = 10;
            result = '🔴 Escudo quebrou! Você recebeu 10 de dano.';
          }
        } else {
          if (roll <= 34) {
            result = '🟢 Esquiva bem-sucedida! Você evitou o dano.';
          } else if (roll <= 67) {
            defenderDamage = 5;
            result = '🟡 Esquiva mal sucedida! Você recebeu 5 de dano.';
          } else {
            defenderDamage = 10;
            result = '🔴 Esquiva falhou! Você recebeu 10 de dano.';
          }
        }

        if (defenderDamage > 0) {
          const boosted = await getOutgoingDamage(attacker, defenderDamage);
          await takeDamage(combat.guildId, defender, boosted, attacker);
        }

        if (attackerDamage > 0) {
          await takeDamage(
            combat.guildId,
            attacker,
            await getOutgoingDamage(defender, attackerDamage),
            defender
          );
        }

        const [defenderHP, attackerHP] = await Promise.all([
          getHP(defender),
          getHP(attacker),
        ]);

        let xpWinnerMessage = '';

        if (defenderHP === 0 && attackerHP > 0) {
          const reward = await addXP(attacker, XP_PER_WIN);

          xpWinnerMessage =
            `\n🏆 <@${attacker}> venceu e recebeu **${XP_PER_WIN} XP**!` +
            ` Nível: **${reward.level}**.`;
        } else if (attackerHP === 0 && defenderHP > 0) {
          const reward = await addXP(defender, XP_PER_WIN);

          xpWinnerMessage =
            `\n🏆 <@${defender}> venceu e recebeu **${XP_PER_WIN} XP**!` +
            ` Nível: **${reward.level}**.`;
        }

        result +=
          `\n\n❤️ <@${defender}>: **${defenderHP}/${MAX_HP} HP**` +
          `\n❤️ <@${attacker}>: **${attackerHP}/${MAX_HP} HP**`;

        result += xpWinnerMessage;

        if (stunnedAttacker) {
          result += '\n💫 O atacante ficou atordoado por 30 segundos e não poderá usar Parry!';
        }

        if (defenderHP === 0) {
          result += `\n💀 <@${defender}> morreu e recebeu o cargo morto!`;
        }

        if (attackerHP === 0) {
          result += `\n💀 <@${attacker}> morreu e recebeu o cargo morto!`;
        }

        await interaction.editReply({
          content: result,
          components: [],
        });
      } catch (error) {
        console.error('Erro ao resolver defesa:', error);

        await interaction.editReply({
          content: 'Ocorreu um erro ao resolver o combate. Avise um administrador.',
          components: [],
        }).catch(() => {});
      } finally {
        release(combat);
      }
    }
  } catch (error) {
    console.error('Erro na interação:', error);

    if (
      interaction.isRepliable() &&
      !interaction.replied &&
      !interaction.deferred
    ) {
      await interaction.reply({
        content: error.message || 'Ocorreu um erro ao executar essa ação.',
        ephemeral: true,
      }).catch(() => {});
    } else if (
      interaction.isRepliable() &&
      interaction.deferred &&
      !interaction.replied
    ) {
      await interaction.editReply({
        content: error.message || 'Ocorreu um erro ao executar essa ação.',
      }).catch(() => {});
    }
  }
});

client.on('messageCreate', async message => {
  try {
    if (!message.guild || message.author.bot) return;
    if (message.content.trim().toLocaleLowerCase('pt-BR') !== 'alexa ativar modo gojo') return;

    const member = await message.guild.members.fetch(message.author.id);
    if (!member.roles.cache.has(GOJO_ROLE_ID)) return;

    await message.reply('modo satoro gozo ativado');
  } catch (error) {
    console.error('Erro no modo Satoro Gojo:', error);
  }
});

/* =========================
   INICIALIZAÇÃO
========================= */

async function start() {
  await initDatabase();
  await registerCommands();
  await client.login(TOKEN);
}

start().catch(error => {
  console.error('Erro ao iniciar o bot:', error);
  process.exit(1);
});

process.on('SIGTERM', async () => {
  await pool.end().catch(() => {});
  process.exit(0);
});
