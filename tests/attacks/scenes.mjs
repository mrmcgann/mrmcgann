// Each way somebody might get in, as it's been done to others, done to us. `rings`: the alarms it's meant to set off; any other is a false one, and a fault.
import { passwords, cookies, inbox } from './scenes/accounts.mjs';
import { others, copy } from './scenes/private.mjs';
import { typed, pages } from './scenes/pages.mjs';
import { inside, traps, doors } from './scenes/inside.mjs';
import { software, flood, edges } from './scenes/edges.mjs';
import { atonce, cheats, forged } from './scenes/cunning.mjs';

export const SCENES = {
  passwords: { what: 'two thousand stolen passwords tried, by something that never tires', play: passwords, rings: ['accounts.guessing'] },
  cookies: { what: "a member's browser copied, cookies and all", play: cookies },
  inbox: { what: "somebody who has a member's email as well", play: inbox },
  others: { what: "a member going through every address there is for somebody else's things", play: others },
  typed: { what: "script typed into everything that can be typed into, then looked at by the people who'd see it", play: typed },
  pages: { what: "a page of ours changed on its way to people, as a shop's checkout was", play: pages, rings: ['website.changed', 'website.script'] },
  copy: { what: 'the whole database walked off with', play: copy },
  inside: { what: 'one of our own, or somebody who has one of their log-ins', play: inside, rings: ['staff.looks'] },
  traps: { what: "things that are only there to be found", play: traps, rings: ['decoy.database', 'decoy.member', 'cloud.secrets-read'] },
  atonce: { what: 'the same thing pressed by many hands in the same instant', play: atonce },
  cheats: { what: 'numbers and words that make no sense, and more sent than was asked for', play: cheats },
  forged: { what: 'passes, links and answers made up at home', play: forged, rings: ['keys.passes'] },
  software: { what: "another company's software, with its key stolen", play: software },
  flood: { what: 'one machine asking for everything as fast as it can', play: flood },
  edges: { what: 'other sites, odd requests, files that aren’t what they say, and addresses of our own we could be sent to', play: edges },
  doors: { what: "somebody's in: every door shut, one at a time, and opened again", play: doors },
};
