const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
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
const CEMETERY_CHANNEL_ID = '1581060347685634139';
const ADMIN_USER_IDS = [
  '1317905202623414363',
  '1249465423036944478',
];
const THIEF_ROLE_ID = '1580965376978718794';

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
  intents: [GatewayIntentBits.Guilds],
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
    name: 'Bomba',
    price: 40,
    description: 'Causa 20 de dano.',
    type: 'damage',
    amount: 20,
  },
};

const combats = new Map();
const playersInCombat = new Map();
const stunned = new Map();

const buckshotChallenges = new Map();
const buckshotGames = new Map();
const playersInBuckshot = new Map();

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
    return { cancelled: false, deadline: updated.rows[0].deadline, targetId: contract.target_id, price: Number(contract.price) };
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

    await lockContractPlayers(db, [contract.requester_id, contract.assassin_id]);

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

async function resolveAssassinContractOnDeath(guildId, targetId, killerId = null) {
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

    const expired = contract.deadline && new Date(contract.deadline).getTime() <= Date.now();

    if (expired) {
      await db.query('ROLLBACK');
      const settled = await settleExpiredAssassinContract(contract.id);
      return settled ? { status: 'expired', ...settled } : null;
    }

    if (killerId && killerId === contract.assassin_id && killerId !== targetId) {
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

async function takeDamage(guildId, userId, amount, killerId = null) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players SET hp = GREATEST(0, hp - $2)
     WHERE user_id = $1 RETURNING hp`,
    [userId, amount]
  );

  const remaining = Number(result.rows[0].hp);

  if (remaining === 0) await markDead(guildId, userId, killerId);

  return remaining;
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
      BASE_DAMAGE,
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

/* =========================
   LOJA E INVENTÁRIO
========================= */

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
      const target = await db.query(
        'SELECT hp, dead FROM players WHERE user_id = $1 FOR UPDATE',
        [targetId]
      );

      if (target.rows[0].dead || Number(target.rows[0].hp) <= 0) {
        throw new Error('Esse jogador está morto e não pode receber o item.');
      }

      newHP = item.type === 'heal'
        ? Math.min(MAX_HP, Number(target.rows[0].hp) + item.amount)
        : Math.max(0, Number(target.rows[0].hp) - item.amount);

      await db.query(
        'UPDATE players SET hp = $2 WHERE user_id = $1',
        [targetId, newHP]
      );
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

  if (useNow && item.type === 'damage' && newHP === 0) {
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
   COMANDOS SLASH
========================= */

const commands = [
  new SlashCommandBuilder()
    .setName('fight')
    .setDescription('Ataca um jogador.')
    .addUserOption(o =>
      o.setName('alvo')
        .setDescription('Jogador que será atacado.')
        .setRequired(true)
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
          { name: 'Bomba', value: 'bomba' }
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
    processExpiredAssassinContracts().catch(error =>
      console.error('Erro ao verificar contratos expirados:', error)
    );
  }, 15000);
});

/* =========================
   INTERAÇÕES
========================= */

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const actor = interaction.user.id;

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
        const defender = target.id;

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

          const effect = item.type === 'heal'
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
          await takeDamage(combat.guildId, defender, defenderDamage, attacker);
        }

        if (attackerDamage > 0) {
          await takeDamage(combat.guildId, attacker, attackerDamage, defender);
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
