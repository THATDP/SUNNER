export type { ServerSettings } from "@/db/schema";
import type { ServerSettings } from "@/db/schema";

export type Presence = "online" | "idle" | "dnd" | "offline" | "invisible";
export type Availability = "online" | "idle" | "dnd" | "invisible";
export type Relation = "self" | "friend" | "incoming" | "outgoing" | "blocked" | "blocked_by" | "none";

export interface UserLite {
  id: string;
  handle: string;
  displayName: string;
  avatarUrl: string | null;
  accent: string;
  presence: Presence;
  statusText: string;
}

export interface PublicUser extends UserLite {
  bannerUrl: string | null;
  bio: string;
  decorations: string[];
  achievements: string[];
  createdAt: string;
  lastSeen: string | null;
  activity: string | null;
  relation: Relation;
}

export interface Me extends PublicUser {
  availability: Availability;
  settings: ServerSettings;
}

export interface FriendEntry {
  user: PublicUser;
  favorite: boolean;
  since: string;
}

export interface FriendsPayload {
  friends: FriendEntry[];
  incoming: PublicUser[];
  outgoing: PublicUser[];
  blocked: PublicUser[];
}

export interface Attachment {
  fileId: string;
  name: string;
  mime: string;
  size: number;
  url: string;
}

export interface ReplyRef {
  id: number;
  authorName: string;
  snippet: string;
  deleted: boolean;
}

export interface Message {
  id: number;
  conversationId: string;
  author: UserLite;
  content: string;
  kind: "text" | "sticker" | "gif" | "activity" | "system";
  attachments: Attachment[];
  replyTo: ReplyRef | null;
  threadRootId: number | null;
  forwarded: boolean;
  pinned: boolean;
  editedAt: string | null;
  deleted: boolean;
  createdAt: string;
  reactions: { emoji: string; userIds: string[] }[];
}

export interface Conversation {
  id: string;
  kind: "dm" | "group" | "room";
  title: string;
  roomId: string | null;
  members: UserLite[];
  muted: boolean;
  unread: number;
  lastMessage: { snippet: string; at: string; authorName: string } | null;
  createdAt: string;
  updatedAt: string;
}

export interface Room {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  kind: "social" | "text" | "voice";
  privacy: "public" | "private";
  temporary: boolean;
  expiresAt: string | null;
  maxMembers: number;
  ownerId: string;
  locked: boolean;
  color: string;
  bannerUrl: string | null;
  conversationId: string | null;
  memberCount: number;
  onlineCount: number;
  voiceCount: number;
  role: "owner" | "mod" | "member" | null;
  inviteCode: string | null;
  createdAt: string;
}

export interface RoomMember {
  user: UserLite;
  role: "owner" | "mod" | "member";
  mutedByMod: boolean;
  online: boolean;
  inVoice: boolean;
}

export interface NotificationItem {
  id: number;
  type: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  read: boolean;
  createdAt: string;
}

export interface VoiceParticipant {
  userId: string;
  muted: boolean;
  deafened: boolean;
  screen: boolean;
}

export type ActivityKind = "poll" | "quiz" | "qa" | "guess" | "challenge" | "giveaway" | "event" | "countdown" | "media";

export interface Activity {
  id: string;
  conversationId: string;
  kind: ActivityKind;
  createdBy: UserLite;
  data: Record<string, unknown>;
  state: Record<string, unknown>;
  closed: boolean;
  createdAt: string;
  responseCount: number;
  mine: Record<string, unknown> | null;
  summary: Record<string, unknown>;
}

export type ServerEvent =
  | { t: "hello"; userId: string }
  | { t: "presence"; userId: string; presence: Presence; statusText: string; activity: string | null }
  | { t: "message"; conversationId: string; message: Message }
  | { t: "message:update"; conversationId: string; message: Message }
  | { t: "typing"; conversationId: string; userId: string; name: string }
  | { t: "conversation"; conversation: Conversation }
  | { t: "conversation:remove"; id: string }
  | { t: "notification"; notification: NotificationItem }
  | { t: "friends" }
  | { t: "profile"; userId: string }
  | { t: "room"; roomId: string }
  | { t: "room:removed"; roomId: string; reason?: string }
  | { t: "voice"; roomId: string; participants: VoiceParticipant[] }
  | { t: "signal"; roomId: string; from: string; data: unknown }
  | { t: "sound"; roomId: string; conversationId: string; from: string; fromName: string; soundId: string; fileId?: string; name?: string }
  | { t: "reaction"; conversationId: string; from: string; fromName: string; emoji: string }
  | { t: "activity"; conversationId: string; activityId?: string }
  | { t: "achievement"; key: string };
