import "server-only";

type RecordValue = Record<string, unknown>;
function record(value: unknown): RecordValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid Discord response");
  return value as RecordValue;
}
function snowflake(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9]{17,20}$/.test(value)) throw new Error("Invalid Discord ID");
  return value;
}
function name(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 100) throw new Error("Invalid Discord name");
  return value;
}
export function canManageGuild(value: unknown): boolean {
  const guild = record(value);
  if (guild.owner === true) return true;
  if (typeof guild.permissions !== "string" || !/^[0-9]{1,30}$/.test(guild.permissions)) return false;
  const permissions = BigInt(guild.permissions);
  return (permissions & (BigInt(8) | BigInt(32) | BigInt(536870912))) !== BigInt(0);
}
export function validateRegistration(expectedDiscordId: string, identity: unknown, guilds: unknown, tokenResponse: unknown) {
  if (snowflake(record(identity).id) !== snowflake(expectedDiscordId)) throw new Error("Discord account mismatch");
  const webhook = record(record(tokenResponse).webhook);
  const guildId = snowflake(webhook.guild_id);
  const channelId = snowflake(webhook.channel_id);
  const webhookId = snowflake(webhook.id);
  if (!Array.isArray(guilds)) throw new Error("Invalid guild list");
  const guild = guilds.map(record).find(item => item.id === guildId);
  if (!guild || !canManageGuild(guild)) throw new Error("Discord management permission required");
  const channel = record(webhook.channel);
  if (snowflake(channel.id) !== channelId) throw new Error("Discord channel mismatch");
  const token = webhook.token;
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,200}$/.test(token)) throw new Error("Invalid webhook token");
  return { guildId, channelId, guildName: name(guild.name), channelName: name(channel.name), webhookId, token };
}
