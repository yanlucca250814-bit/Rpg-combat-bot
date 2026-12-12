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
const ADMIN_USER_ID = '1317905202623414363';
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

let nextCombatId = 1;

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
     FROM players
     WHERE user_id = $1`,
    [userId]
  );

  return result.rows[0];
}

async function getHP(userId) {
  const player = await getPlayer(userId);
  return Number(player.hp);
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

  return {
    xp: Number(result.rows[0].xp),
    level: Number(result.rows[0].level),
  };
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

      return {
        success: false,
        balance,
      };
    }

    const result = await db.query(
      `UPDATE players
       SET balance = balance - $2
       WHERE user_id = $1
       RETURNING balance`,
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

  if (player.dead || Number(player.hp) <= 0) {
    return true;
  }

  try {
    const member = await guild.members.fetch(userId);
    return member.roles.cache.has(DEAD_ROLE_ID);
  } catch (error) {
    console.error('Erro ao verificar cargo de morto:', error);
    return false;
  }
}

async function markDead(guildId, userId) {
  const update = await pool.query(
    `UPDATE players
     SET hp = 0, dead = TRUE
     WHERE user_id = $1 AND dead = FALSE
     RETURNING user_id`,
    [userId]
  );

  const firstAnnouncement = update.rowCount > 0;

  try {
    const guild = await client.guilds.fetch(guildId);

    try {
      const member = await guild.members.fetch(userId);

      if (!member.roles.cache.has(DEAD_ROLE_ID)) {
        await member.roles.add(
          DEAD_ROLE_ID,
          'Jogador chegou a 0 HP'
        );
      }
    } catch (error) {
      console.error('Não foi possível aplicar o cargo morto:', error);
    }

    try {
      const cemetery = await guild.channels.fetch(
        CEMETERY_CHANNEL_ID
      );

      if (
        firstAnnouncement &&
        cemetery &&
        cemetery.isTextBased()
      ) {
        await cemetery.send(
          `💀 <@${userId}> morreu e foi enviado ao cemitério!`
        );
      }
    } catch (error) {
      console.error('Não foi possível anunciar no cemitério:', error);
    }
  } catch (error) {
    console.error('Erro ao processar morte:', error);
  }
}

async function takeDamage(guildId, userId, amount) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players
     SET hp = GREATEST(0, hp - $2)
     WHERE user_id = $1
     RETURNING hp`,
    [userId, amount]
  );

  const remaining = Number(result.rows[0].hp);

  if (remaining === 0) {
    await markDead(guildId, userId);
  }

  return remaining;
}

async function healPlayer(userId, amount) {
  await ensurePlayer(userId);

  const result = await pool.query(
    `UPDATE players
     SET hp = LEAST($2, hp + $3)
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
      BASE_DAMAGE
    );

    let rewardMessage = '';

    if (remaining === 0) {
      const attackerHP = await getHP(combat.attacker);

      if (attackerHP > 0) {
        const reward = await addXP(
          combat.attacker,
          XP_PER_WIN
        );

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
    console.error('Erro ao finalizar tempo do combate:', error);

    await combat.message.edit({
      content: 'O tempo acabou, mas ocorreu um erro ao aplicar o resultado. Avise um administrador.',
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
  ];
}

async function buyItem(userId, itemId) {
  const item = ITEMS[itemId];

  if (!item) {
    throw new Error('Esse item não existe na loja.');
  }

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
      throw new Error(
        'Saldo insuficiente! Você não tem dinheiro para comprar esse item.'
      );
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
    `SELECT item_id, quantity
     FROM inventory
     WHERE user_id = $1 AND quantity > 0
     ORDER BY item_id`,
    [userId]
  );

  return result.rows;
}

async function changeItem(userId, targetId, itemId, useNow, guildId) {
  const item = ITEMS[itemId];

  if (!item) {
    throw new Error('Item inválido.');
  }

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
       WHERE user_id = $1 AND item_id = $2
       FOR UPDATE`,
      [userId, itemId]
    );

    if (
      !inventory.rowCount ||
      Number(inventory.rows[0].quantity) < 1
    ) {
      throw new Error('Você não possui esse item no inventário!');
    }

    if (useNow) {
      const target = await db.query(
        'SELECT hp, dead FROM players WHERE user_id = $1 FOR UPDATE',
        [targetId]
      );

      if (
        target.rows[0].dead ||
        Number(target.rows[0].hp) <= 0
      ) {
        throw new Error('Esse jogador está morto e não pode receber o item.');
      }

      if (item.type === 'heal') {
        newHP = Math.min(
          MAX_HP,
          Number(target.rows[0].hp) + item.amount
        );
      } else {
        newHP = Math.max(
          0,
          Number(target.rows[0].hp) - item.amount
        );
      }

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
      `UPDATE inventory
       SET quantity = quantity - 1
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

  if (
    useNow &&
    item.type === 'damage' &&
    newHP === 0
  ) {
    await markDead(guildId, targetId);
  }

  return newHP;
}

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
      `UPDATE players
       SET balance = balance + $2
       WHERE user_id = $1
       RETURNING balance`,
      [targetId, amount]
    );
  } else if (action === 'retirar') {
    result = await pool.query(
      `UPDATE players
       SET balance = balance - $2
       WHERE user_id = $1 AND balance >= $2
       RETURNING balance`,
      [targetId, amount]
    );
  } else if (action === 'definir') {
    result = await pool.query(
      `UPDATE players
       SET balance = $2
       WHERE user_id = $1
       RETURNING balance`,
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
     SET balance = balance + $2,
         last_salary_at = NOW()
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
      new Date(data.last_salary_at).getTime() +
      SALARY_COOLDOWN
    );

    throw new Error(
      `Você já recebeu seu salário. Tente novamente <t:${Math.ceil(next.getTime() / 1000)}:R>.`
    );
  }

  return Number(result.rows[0].balance);
}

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
    .setName('perfil')
    .setDescription('Mostra o perfil de um jogador.')
    .addUserOption(o =>
      o.setName('jogador')
        .setDescription('Jogador que deseja consultar.')
        .setRequired(false)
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
});

client.on('interactionCreate', async interaction => {
  try {
    if (interaction.isChatInputCommand()) {
      const actor = interaction.user.id;

      if (interaction.commandName === 'xp') {
        if (actor !== ADMIN_USER_ID) {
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
        if (actor !== ADMIN_USER_ID) {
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

        if (playersInCombat.has(actor)) {
          return interaction.reply({
            content: 'Você não pode assaltar enquanto estiver em combate.',
            ephemeral: true,
          });
        }

        if (playersInCombat.has(target.id)) {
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
          const result = await stealMoney(
            target.id,
            ASSAULT_AMOUNT
          );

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
              '\n⚠️ Você atingiu três falhas, mas não foi possível aplicar o cargo ladrão. Avise um administrador.';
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

        const [player, member] = await Promise.all([
          getPlayer(target.id),
          interaction.guild.members.fetch(target.id),
        ]);

        const roles = member.roles.cache
          .filter(role => role.id !== interaction.guild.id)
          .sort((a, b) => b.position - a.position)
          .map(role => `<@&${role.id}>`);

        const roleText = roles.length
          ? roles.join(', ')
          : 'Nenhum cargo';

        return interaction.editReply({
          content:
            `👤 **PERFIL DE ${target.username}**\n\n` +
            `🏆 **Nível:** ${Number(player.level)}\n` +
            `⭐ **XP:** ${Number(player.xp)}\n` +
            `❤️ **Vida:** ${Number(player.hp)}/${MAX_HP} HP\n` +
            `💰 **Dinheiro:** R$${Number(player.balance)}\n` +
            `🎖️ **Cargos:** ${roleText}\n` +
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
          playersInCombat.has(defender)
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

        if (playersInCombat.has(target.id)) {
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
            `🧪 **Poção de cura — R$50**\n` +
            `${ITEMS.pocao.description}\n\n` +
            `💣 **Bomba — R$40**\n` +
            `${ITEMS.bomba.description}\n\n` +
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

      if (interaction.commandName === 'salario') {
        const balance = await claimSalary(actor);

        return interaction.reply({
          content:
            `💰 Você recebeu seu salário de **R$${SALARY_AMOUNT}**!\n` +
            `Saldo atual: **R$${balance}**.`,
        });
      }
    }

    if (interaction.isButton()) {
      if (interaction.customId.startsWith('loja:comprar:')) {
        const itemId = interaction.customId.split(':')[2];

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

      if (!interaction.customId.startsWith('defesa:')) {
        return;
      }

      const [, defense, id] = interaction.customId.split(':');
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
          await takeDamage(
            combat.guildId,
            defender,
            defenderDamage
          );
        }

        if (attackerDamage > 0) {
          await takeDamage(
            combat.guildId,
            attacker,
            attackerDamage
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
