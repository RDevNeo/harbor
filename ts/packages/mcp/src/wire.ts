import { integrate } from "./apps.ts";
import * as discord from "./discord.ts";
import * as gmail from "./gmail.ts";
import * as whatsapp from "./whatsapp.ts";

integrate({
  profileEmail: (token) => gmail.profileEmail(token),
  // Discord's tools are off (discord.ts): turns still get its server, which says so, in place of any other Discord one
  discord: { signedIn: () => false, available: () => true, accountName: () => undefined, signOut: () => {}, login: () => Promise.reject(new Error(discord.OFF)) },
  whatsapp: {
    signedIn: () => whatsapp.signedIn(),
    accountName: () => whatsapp.accountName(),
    signOut: () => whatsapp.signOut(),
    login: (signal, update) => whatsapp.login(signal, update),
  },
});
