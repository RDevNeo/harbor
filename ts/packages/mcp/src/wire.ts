import { integrate } from "./apps.ts";
import * as discord from "./discord.ts";
import * as gmail from "./gmail.ts";
import * as whatsapp from "./whatsapp.ts";

integrate({
  profileEmail: (token) => gmail.profileEmail(token),
  // Discord's tools (discord.ts): every turn of this PC's own chats gets the server, which reaches every account through
  // Hub and Discord Host; nothing signs Discord in or out here
  discord: { signedIn: () => false, available: () => true, accountName: () => undefined, signOut: () => {}, login: () => Promise.reject(new Error(discord.NO_SIGNIN)) },
  whatsapp: {
    signedIn: () => whatsapp.signedIn(),
    accountName: () => whatsapp.accountName(),
    signOut: () => whatsapp.signOut(),
    login: (signal, update) => whatsapp.login(signal, update),
  },
});
