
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

function getHP(id) {
  if (!hp.has(id)) hp.set(id, MAX_HP);
  return hp.get(id);
}

function takeDamage(id, amount) {
  const value = Math.max(0, getHP(id) - amount);
  hp.set(id, value);
  return value;
}

function release(combat) {
  clearTimeout(combat.timer);
  combat.phase = "done";
  combats.delete(combat.id);
  playersInCombat.delete(combat.attacker);
  playersInCombat.delete(combat.defender);
}

async function finishTimeout(combat, phase) {
  if (combat.phase !== phase) return;

  const remaining = takeDamage(combat.defender, DAMAGE);

  const message =
    `⏰ O tempo acabou!\n` +
    `<@${combat.defender}> recebeu 10 de dano por não agir.\n` +
    `❤️ HP restante: **${remaining}/${MAX_HP}**` +
    (remaining === 0 ? "\n💀 Ficou com 0 HP!" : "");

  try {
    await combat.message.edit({
      content: message,
      components: []
    });
  } catch (error) {
    console.error(error);
  }

  release(combat);
}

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

const commands = [
  new SlashCommandBuilder()
    .setName("fight")
    .setDescription("Ataca um jogador.")
    .addUserOption(option =>
      option.setName("alvo")
        .setDescription("Jogador que será atacado.")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("parry")
    .setDescription("Escolhe uma defesa.")
];

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);

  await rest.put(
    Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID),
    { body: commands.map(command => command.toJSON()) }
  );

  console.log("Comandos registrados!");
}

client.once("ready", () => {
  console.log(`Bot conectado: ${client.user.tag}`);
});

client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isChatInputCommand()) {

      if (interaction.commandName === "fight") {
        const attacker = interaction.user.id;
        const target = interaction.options.getUser("alvo");
        const defender = target.id;

        if (target.bot) {
          return interaction.reply({
            content: "Você não pode atacar um bot.",
            ephemeral: true
          });
        }

        if (attacker === defender) {
          return interaction.reply({
            content: "Você não pode atacar a si mesmo.",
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

        const stunUntil = stunned.get(attacker);

        if (stunUntil && Date.now() < stunUntil) {
          return interaction.reply({
            content: "Você está atordoado e não pode iniciar combate.",
            ephemeral: true
          });
        }

        stunned.delete(attacker);
        getHP(attacker);
        getHP(defender);

        const id = String(nextId++);

        const combat = {
          id,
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
    }

    if (interaction.isButton()) {
      if (!interaction.customId.startsWith("defesa:")) return;

      const [, defense, id] = interaction.customId.split(":");
      const combat = combats.get(id);

      if (!combat || combat.phase !== "choosing_defense") {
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

      clearTimeout(combat.timer);

      const attacker = combat.attacker;
      const defender = combat.defender;

      const roll = Math.floor(Math.random() * 100) + 1;

      let defenderDamage = 0;
      let attackerDamage = 0;
      let result = "";
      let stunnedAttacker = false;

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
      } else if (defense === "escudo") {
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
      } else if (defense === "esquiva") {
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
        return interaction.reply({
          content: "Defesa inválida.",
          ephemeral: true
        });
      }

      if (defenderDamage > 0) {
        takeDamage(defender, defenderDamage);
      }

      if (attackerDamage > 0) {
        takeDamage(attacker, attackerDamage);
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
        result += `\n💀 <@${defender}> ficou com 0 HP!`;
      }

      if (attackerHP === 0) {
        result += `\n💀 <@${attacker}> ficou com 0 HP!`;
      }

      await interaction.update({
        content: result,
        components: []
      });

      release(combat);
    }
  } catch (error) {
    console.error("Erro na interação:", error);

    if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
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
