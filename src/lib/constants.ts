export const DECORATIONS: Record<string, { label: string; icon: string }> = {
  "sun-ring": { label: "Anel solar", icon: "☀️" },
  sparkles: { label: "Faíscas", icon: "✨" },
  halo: { label: "Halo", icon: "😇" },
  flame: { label: "Brasa", icon: "🔥" },
  moon: { label: "Lua", icon: "🌙" },
  crown: { label: "Coroa", icon: "👑" },
};

export const ACHIEVEMENTS: Record<string, { label: string; desc: string; icon: string }> = {
  welcome: { label: "Primeiro raio", desc: "Criou sua identidade no SUNNER.", icon: "🌅" },
  first_friend: { label: "Boa companhia", desc: "Fez sua primeira amizade.", icon: "🤝" },
  first_room: { label: "Anfitrião", desc: "Criou sua primeira sala.", icon: "🏠" },
  first_message: { label: "Quebra-gelo", desc: "Enviou sua primeira mensagem.", icon: "💬" },
  first_voice: { label: "Na voz", desc: "Entrou em uma sala de voz.", icon: "🎙️" },
  first_activity: { label: "Animador", desc: "Criou uma atividade em grupo.", icon: "🎉" },
};

export const EMOJIS = [
  "😀😁😂🤣😊😍🥰😘😎🤩🥳😏😴🤔🙄😬😭😡🥺😅😇🤗🤫🫡🫠".match(/./gu)!,
  "👍👎👏🙌🙏💪🤝✌️🤞👋🤙👀🫶❤️🧡💛💚💙💜🖤💔🔥✨⭐🌟".match(/\p{Extended_Pictographic}\uFE0F?/gu)!,
  "🎮🎧🎵🎬🎉🎂🍕🍔🍟🍿☕🍺🏆⚽🏀🚀🌈☀️🌙⚡💡🎁📷💻".match(/\p{Extended_Pictographic}\uFE0F?/gu)!,
].flat();

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "🔥", "😮", "🎉"];

export const STICKERS: { id: string; emoji: string; label: string; bg: string }[] = [
  { id: "sun", emoji: "🌞", label: "Bom dia!", bg: "#f9a826" },
  { id: "gg", emoji: "🏆", label: "GG!", bg: "#d98e04" },
  { id: "fire", emoji: "🔥", label: "Pegando fogo", bg: "#e8590c" },
  { id: "love", emoji: "🥰", label: "Amei", bg: "#e64980" },
  { id: "lol", emoji: "🤣", label: "Kkkkk", bg: "#f59f00" },
  { id: "think", emoji: "🤔", label: "Hmm...", bg: "#5c7cfa" },
  { id: "cry", emoji: "😭", label: "Chorando", bg: "#339af0" },
  { id: "cool", emoji: "😎", label: "Tranquilo", bg: "#12b886" },
  { id: "party", emoji: "🥳", label: "Festa!", bg: "#be4bdb" },
  { id: "sleep", emoji: "😴", label: "Zzz", bg: "#748ffc" },
  { id: "brain", emoji: "🧠", label: "Cérebro", bg: "#f06595" },
  { id: "rocket", emoji: "🚀", label: "Decolou", bg: "#7950f2" },
];

export const AVAILABILITY_LABEL: Record<string, string> = {
  online: "Disponível",
  idle: "Ausente",
  dnd: "Não perturbe",
  invisible: "Invisível",
  offline: "Offline",
};

export const ROOM_KIND_LABEL: Record<string, string> = {
  social: "Social",
  text: "Texto",
  voice: "Voz",
};
