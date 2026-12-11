
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle
} = require("discord.js");

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const GUILD_ID = process.env.GUILD_ID;

const DEAD_ROLE_ID = "1581064537472368831";
const CEMETERY_CHANNEL_ID = "1581060347685634139";

if (!TOKEN || !CLIENT_ID || !GUILD_ID) {
  throw new Error("Configure as variáveis no Railway.");
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

const MAX_HP = 100;
const DAMAGE = 10;
const TURN_TIME = 15000;

const hp = new Map();
const combats = new Map();
const playersInCombat = new Map();
const stunned = new Map();

let nextId = 1;

function getHP(userId) {
  if (!hp.has(userId)) {
    hp.set(userId, MAX_HP);
  }

  return hp.get(userId);
}

// VERIFICA SE O JOGADOR ESTÁ MORTO
async function isDead(guild, userId) {
  if (getHP(userId) <= 0) return true;

  try {
    const member = await guild.members.fetch(userId);
    return member.roles.cache.has(DEAD_ROLE_ID);
  } catch (error) {
    console.error("Erro ao verificar jogador:", error);
    return false;
  }
}

// APLICA O CARGO DE MORTO
async function markDead(guildId, userId) {
  try {
    const guild = await client.guilds.fetch(guildId);
    const member = await guild.members.fetch(userId);

    if (!member.roles.cache.has(DEAD_ROLE_ID)) {
      await member.roles.add(
        DEAD_ROLE_ID,
        "Jogador chegou a 0 HP"
      );
    }

    const cemetery = await guild.channels.fetch(
      CEMETERY_CHANNEL_ID
    );

    if (cemetery && cemetery.isTextBased()) {
      await cemetery.send(
        `💀 <@${userId}> morreu e foi enviado ao cemitério!`
      );
    }
  } catch (error) {
    console.error("Erro ao aplicar cargo de morto:", error);
  }
}

// APLICA DANO E VERIFICA MORTE
async function takeDamage(guildId, userId, amount) {
  const newHP = Math.max(0, getHP(userId) - amount);

  hp.set(userId, newHP);

  if (newHP === 0) {
    await markDead(guildId, userId);
  }

  return newHP;
}

// ATORDOAMENTO
function isStunned(userId) {
  const until = stunned.get(userId);

  if (!until) return false;

  if (Date.now() >= until) {
    stunned.delete(userId);
    return false;
  }

  return true;
}

// ENCERRA COMBATE
function release(combat) {
  clearTimeout(combat.timer);

  combat.phase = "done";

  combats.delete(combat.id);
  playersInCombat.delete(combat.attacker);
  playersInCombat.delete(combat.defender);
}

// TEMPO ESGOTADO
async function finishTimeout(combat, phase) {
  if (combat.phase !== phase) return;

  combat.phase = "resolving";

  try {
    const remaining = await takeDamage(
      combat.guildId,
      combat.defender,
      DAMAGE
    );

    const message =
      `⏰ O tempo acabou!\n` +
      `<@${combat.defender}> recebeu 10 de dano.\n` +
      `❤️ HP restante: **${remaining}/${MAX_HP}**` +
      (remaining === 0
        ? "\n💀 O jogador morreu e recebeu o cargo morto!"
        : "");

    await combat.message.edit({
      content: message,
      components: []
    });
  } catch (error) {
    console.error("Erro no fim do tempo:", error);
  } finally {
    release(combat);
  }
}

// BOTÕES DE DEFESA
function buttons(id) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`defesa:parry:${id}`)
        .setLabel("Parry")
        .setStyle(ButtonStyle.Primary),

      new ButtonBuilder()
        .setCustomId(`defesa:escudo:${id}`)
        .setLabel("Escudo")
        .setStyle(ButtonStyle.Success),

      new ButtonBuilder()
        .setCustomId(`defesa:esquiva:${id}`)
        .setLabel("Esquiva")
        .setStyle(ButtonStyle.Secondary)
    )
  ];
}

// COMANDOS
const commands = [
  new SlashCommandBuilder()
    .setName("fight")
    .setDescription("Ataca um jogador.")
    .addUserOption(option =>
      option
        .setName("alvo")
        .setDescription("Jogador que será atacado.")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("parry")
    .setDescription("Escolhe uma defesa."),

  new SlashCommandBuilder()
    .setName("reviver")
    .setDescription("Revive um jogador morto.")
    .addUserOption(option =>
      option
        .setName("jogador")
        .setDescription("Jogador que será revivido.")
        .setRequired(true)
    )
];

// REGISTRA OS COMANDOS NO DISCORD
async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    {
      body: commands.map(command => command.toJSON())
    }
  );

  console.log("Comandos registrados!");
}

client.once("ready", () => {
  console.log(`Bot conectado: ${client.user.tag}`);
});

client.on("interactionCreate", async interaction => {
  try {

    // COMANDOS SLASH
    if (interaction.isChatInputCommand()) {

      // FIGHT
      if (interaction.commandName === "fight") {
        const attacker = interaction.user.id;
        const target = interaction.options.getUser("alvo");
        const defender = target.id;

        if (target.bot || attacker === defender) {
          return interaction.reply({
            content: "Alvo inválido.",
            ephemeral: true
          });
        }

        if (
          await isDead(interaction.guild, attacker) ||
          await isDead(interaction.guild, defender)
        ) {
          return interaction.reply({
            content: "Jogadores mortos não podem participar de combates.",
            ephemeral: true
          });
        }

        if (
          playersInCombat.has(attacker) ||
          playersInCombat.has(defender)
        ) {
          return interaction.reply({
            content: "Um dos jogadores já está em combate.",
            ephemeral: true
          });
        }

        if (isStunned(attacker)) {
          return interaction.reply({
            content: "Você está atordoado e não pode iniciar combate.",
            ephemeral: true
          });
        }

        getHP(attacker);
        getHP(defender);

        const id = String(nextId++);

        const combat = {
          id,
          guildId: interaction.guildId,
          attacker,
          defender,
          phase: "waiting_parry",
          timer: null,
          message: null
        };

        combats.set(id, combat);

        playersInCombat.set(attacker, id);
        playersInCombat.set(defender, id);

        await interaction.reply({
          content:
            `⚔️ <@${attacker}> atacou <@${defender}>!\n` +
            `<@${defender}>, você tem **15 segundos** para usar /parry.\n` +
            `Se não usar, receberá 10 de dano.`
        });

        combat.message = await interaction.fetchReply();

        combat.timer = setTimeout(
          () => finishTimeout(combat, "waiting_parry"),
          TURN_TIME
        );

        return;
      }

      // PARRY
      if (interaction.commandName === "parry") {
        const defender = interaction.user.id;
        const id = playersInCombat.get(defender);
        const combat = id ? combats.get(id) : null;

        if (!combat || combat.phase !== "waiting_parry") {
          return interaction.reply({
            content: "Você não tem um combate aguardando defesa.",
            ephemeral: true
          });
        }

        if (combat.defender !== defender) {
          return interaction.reply({
            content: "Somente o jogador atacado pode se defender.",
            ephemeral: true
          });
        }

        clearTimeout(combat.timer);

        combat.phase = "choosing_defense";

        await interaction.reply({
          content:
            `🛡️ <@${defender}>, escolha sua defesa!\n` +
            `Você tem **15 segundos**.`,
          components: buttons(combat.id)
        });

        combat.message = await interaction.fetchReply();

        combat.timer = setTimeout(
          () => finishTimeout(combat, "choosing_defense"),
          TURN_TIME
        );

        return;
      }

      // REVIVER
      if (interaction.commandName === "reviver") {
        const actor = interaction.user;
        const target = interaction.options.getUser("jogador");

        if (interaction.channelId !== CEMETERY_CHANNEL_ID) {
          return interaction.reply({
            content: "Você só pode usar /reviver no canal cemitério.",
            ephemeral: true
          });
        }

        if (target.bot || target.id === actor.id) {
          return interaction.reply({
            content: "Você não pode reviver esse jogador.",
            ephemeral: true
          });
        }

        if (await isDead(interaction.guild, actor.id)) {
          return interaction.reply({
            content: "Jogadores mortos não podem usar /reviver.",
            ephemeral: true
          });
        }

        if (playersInCombat.has(target.id)) {
          return interaction.reply({
            content: "Esse jogador ainda está em combate.",
            ephemeral: true
          });
        }

        const targetMember = await interaction.guild.members.fetch(
          target.id
        );

        const targetIsDead =
          getHP(target.id) <= 0 ||
          targetMember.roles.cache.has(DEAD_ROLE_ID);

        if (!targetIsDead) {
          return interaction.reply({
            content: "Esse jogador não está morto.",
            ephemeral: true
          });
        }

        await targetMember.roles.remove(
          DEAD_ROLE_ID,
          "Jogador foi revivido"
        );

        hp.set(target.id, 10);

        return interaction.reply({
          content:
            `✨ <@${target.id}> foi revivido!\n` +
            `❤️ Vida restaurada: **10/${MAX_HP} HP**.`
        });
      }
    }

    // BOTOES DE DEFESA
    if (interaction.isButton()) {
      if (!interaction.customId.startsWith("defesa:")) return;

      const [, defense, id] = interaction.customId.split(":");
      const combat = combats.get(id);

      if (
        !combat ||
        combat.phase !== "choosing_defense" ||
        combat.guildId !== interaction.guildId
      ) {
        return interaction.reply({
          content: "Esse combate já terminou.",
          ephemeral: true
        });
      }

      if (interaction.user.id !== combat.defender) {
        return interaction.reply({
          content: "Somente o jogador atacado pode escolher a defesa.",
          ephemeral: true
        });
      }

      combat.phase = "resolving";
      clearTimeout(combat.timer);

      await interaction.deferUpdate();

      const attacker = combat.attacker;
      const defender = combat.defender;

      const roll = Math.floor(Math.random() * 100) + 1;

      let defenderDamage = 0;
      let attackerDamage = 0;
      let result = "";
      let stunnedAttacker = false;

      // PARRY
      if (defense === "parry") {
        if (roll <= 34) {
          attackerDamage = 5;
          result = "🟢 Parry bem-sucedido! Dano anulado e 5 de dano refletido.";
        } else if (roll <= 67) {
          defenderDamage = 5;
          result = "🟡 Parry mal sucedido! Você recebeu 5 de dano.";
        } else {
          defenderDamage = 15;
          result = "🔴 Parry falhou! Você recebeu 15 de dano.";
        }
      }

      // ESCUDO
      else if (defense === "escudo") {
        if (roll <= 50) {
          result = "🟢 Escudo bem-sucedido! Ataque bloqueado.";

          if (Math.random() < 0.20) {
            stunned.set(attacker, Date.now() + 30000);
            stunnedAttacker = true;
          }
        } else {
          defenderDamage = 10;
          result = "🔴 Escudo quebrou! Você recebeu 10 de dano.";
        }
      }

      // ESQUIVA
      else if (defense === "esquiva") {
        if (roll <= 34) {
          result = "🟢 Esquiva bem-sucedida! Você evitou o dano.";
        } else if (roll <= 67) {
          defenderDamage = 5;
          result = "🟡 Esquiva mal sucedida! Você recebeu 5 de dano.";
        } else {
          defenderDamage = 10;
          result = "🔴 Esquiva falhou! Você recebeu 10 de dano.";
        }
      } else {
        release(combat);

        return interaction.editReply({
          content: "Defesa inválida.",
          components: []
        });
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

      const defenderHP = getHP(defender);
      const attackerHP = getHP(attacker);

      result +=
        `\n\n❤️ <@${defender}>: **${defenderHP}/${MAX_HP} HP**` +
        `\n❤️ <@${attacker}>: **${attackerHP}/${MAX_HP} HP**`;

      if (stunnedAttacker) {
        result += "\n💫 O atacante ficou atordoado por 30 segundos!";
      }

      if (defenderHP === 0) {
        result += `\n💀 <@${defender}> morreu e recebeu o cargo morto!`;
      }

      if (attackerHP === 0) {
        result += `\n💀 <@${attacker}> morreu e recebeu o cargo morto!`;
      }

      try {
        await interaction.editReply({
          content: result,
          components: []
        });
      } finally {
        release(combat);
      }
    }

  } catch (error) {
    console.error("Erro na interação:", error);

    if (
      interaction.isRepliable() &&
      !interaction.replied &&
      !interaction.deferred
    ) {
      await interaction.reply({
        content: "Ocorreu um erro ao executar essa ação.",
        ephemeral: true
      }).catch(() => {});
    }
  }
});

async function start() {
  await registerCommands();
  await client.login(TOKEN);
}

start().catch(error => {
  console.error("Erro ao iniciar o bot:", error);
  process.exit(1);
});
