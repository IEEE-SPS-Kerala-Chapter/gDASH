// Content of the gIGNITE Hackathon Blueprint.
//
// Only the brief's Section 6 (source content) and Section 5 (items to
// confirm) are used. Every source bullet has a label in SOURCE_ITEMS; blocks
// carry `src` so the build can write coverage.md with the page of each one.

export const BUILD_DATE = "22 November 2026";

// ---------------------------------------------------------------------------
// Master list of source items: one per bullet / table / paragraph of Section 6.
export const SOURCE_ITEMS = [
  "6.1 Name: gIGNITE, 24-hour hackathon",
  "6.1 Venue: FISAT, Angamaly",
  "6.1 Dates: 16–17 January 2027; Day 0 Fri 15, Day 1 Sat 16, Day 2 Sun 17",
  "6.2 Main venue: FISAT Auditorium",
  "6.2 Control room: FISAT Conference Room (= conference hall); tabulation, final-round discussion, core-team meetings",
  "6.2 Mentors' discussion room: FISAT Idea Lab",
  "6.2 Power nap rooms: EC Seminar Hall (boys, first floor); EI classroom (girls, ground floor, south quadrangle); south quadrangle rules; 2 volunteers per room, 2-hour rotation via gdash",
  "6.2 Food area: canteen near the auditorium",
  "6.2 Guest rooms: near the auditorium, freshen-up and power nap, beds",
  "6.2 Electric & tech support: just in front of the auditorium",
  "6.2 Registration desks: near the auditorium, under the car shed if possible",
  "6.3 Rectangular auditorium; only main entry open; other doors locked",
  "6.3 Carpeted and masked with sheets or cloths (hackathon habitat)",
  "6.3 20 round tables, 100 chairs, 40 bean bags (2 per team)",
  "6.3 Placard with team name and ID; flag platform (gIGNITE, Gadgeon, IEEE SPS KC, IEEE FISAT SB)",
  "6.3 One 5-point power extension per team",
  "6.3 20 snack stools, one per table, 5 bottles of mineral water each",
  "6.3 Wi-Fi routers placed as needed, stable and distributed",
  "6.3 Hackathon Control Desk and its duties",
  "6.3 Stress-free zone and its rules",
  "6.3 Snack zone",
  "6.3 Main stage: LED walls, guest chairs, teapoy, inauguration, timer screen, hanging speakers",
  "6.4 4 registration desks; 3 volunteers per desk (scan, verify on paper, give kits)",
  "6.4 Registration goodie kit (7 items)",
  "6.5 Design committee designs all goodies, certificates, cheques and other design items",
  "6.5 Everything in the goodie kit designed by the Design committee",
  "6.5 Certificates for all 100 participants, generated two days before, hard copies",
  "6.5 Scheduled thank-you mail with certificates to team leaders",
  "6.6 Judging authority: core team and Gadgeon senior officials",
  "6.7 Schedule notes: hacking 12 PM–12 PM; inauguration 1.5 h max; final round in parallel",
  "6.7 Day 0 table",
  "6.7 Day 1 table",
  "6.7 Day 2 table",
  "6.7 Why the final round runs in parallel",
  "6.8 3 evaluation phases; 12 mentors, 4 panels of 3; 5 teams per panel (A–D)",
  "6.8 Mentor document holder file contents",
  "6.8 After each phase (7 steps)",
  "6.8 Every phase follows the same process",
  "6.8 Personal file holders; never taken home; handed to Mentor committee if leaving",
  "6.8 Final tabulation entered correctly, re-verified at least twice, signed by Mentor Committee Head",
  "6.8 Cheques, medals, trophies, winner certificates: Logistics prepares, Mentor committee verifies",
  "6.9 Permissions for the venue and surrounding area",
  "6.9 Guest rooms, Wi-Fi/internet tech support, electrical support",
  "6.9 Conference room, Idea Lab, canteen, power nap rooms",
  "6.9 Space for registration desks, under the car shed if possible",
  "6.9 Small ambulance or pickup vehicle near the auditorium",
  "6.9 Use of the canteen at food timings",
  "6.9 Buses towards city points such as Angamaly",
  "6.10 Committees work as a network",
  "6.10 Core team members",
  "6.10 Operations committee members; all committees under it",
  "6.10 Each committee: Gadgeon + IEEE SPS KC professionals, student lead",
  "6.10 Mentor committee: separate entity",
  "6.11 Registration committee",
  "6.11 Program committee",
  "6.11 Technical committee",
  "6.11 Hospitality committee",
  "6.11 Food committee",
  "6.11 Media committee",
  "6.11 Mentor committee",
  "6.11 Ideation committee",
  "6.11 Logistics committee",
  "6.11 Finance committee",
  "6.11 Safety & Security committee",
  "6.11 Power Nap committee",
  "6.11 Design committee",
  "6.12 Walkie-talkies for student leads and core team",
  "6.12 Code language to avoid panic",
  "5.1 TBC: shortlisted teams and main judges",
  "5.2 TBC: committee professionals, student leads, Mentor Committee Head",
];

// ---------------------------------------------------------------------------
// Helpers
const ch = (num, title, short, lead, src) => ({ t: "chapter", num, title, short, lead, src });
const app = (letter, title, lead, src) => ({ t: "chapter", num: letter, appendix: true, title, short: title, lead, src });
const h2 = (text, src, o = {}) => ({ t: "h2", text, src, ...o });
const h3 = (text, src) => ({ t: "h3", text, src });
const p = (text, src, o = {}) => ({ t: "p", text, src, ...o });
const ul = (items, src) => ({ t: "list", kind: "bullet", items, src });
const ck = (items, src) => ({ t: "list", kind: "check", items, src });
const cols = (spec) =>
  spec.split("|").map((s) => {
    const [label, w] = s.split(":");
    return { label, w: Number(w) };
  });
const tbl = (spec, rows, src, opts = {}) => ({ t: "table", cols: cols(spec), rows, src, opts });
const co = (kind, body, o = {}) => ({ t: "callout", kind, body, ...o });
const TBC = "!!To be confirmed!!";

// Items to confirm (Section 5 of the brief, plus points the source leaves open).
export const CONFIRM_ITEMS = [
  {
    title: "Final round size and main judges",
    text: "Number of shortlisted teams for the final round, and the main judges.",
    src: "5.1 TBC: shortlisted teams and main judges",
  },
  {
    title: "Committee names",
    text: "Names of the Gadgeon professional, the IEEE SPS KC professional and the student lead for each committee, and the Mentor Committee Head.",
    src: "5.2 TBC: committee professionals, student leads, Mentor Committee Head",
  },
  {
    title: "Goodie kit recipients",
    text: "Who receives the T-shirt, laptop sleeve, notepad and printed gdash ticket. The source names recipients only for stickers and file and pen (participants) and ID cards (participants, volunteers and judges).",
  },
  {
    title: "Power nap room opening hours",
    text: "The Day 1 schedule shows the power nap rooms open during quiet hours, 2:00 AM – 5:00 AM. Confirm whether the rooms are also open at other times.",
  },
];
const tbc = (n) => {
  const it = CONFIRM_ITEMS[n - 1];
  return co("tbc", `${it.text} (Appendix A, item ${n})`, { src: it.src });
};

// ---- shared lists -----------------------------------------------------------
const KIT = [
  ["T-shirt", "Not stated in the source — !!to be confirmed!! (Appendix A, item 3)"],
  ["Stickers", "Participants"],
  ["Laptop sleeve", "Not stated in the source — !!to be confirmed!! (Appendix A, item 3)"],
  ["File and pen", "Participants"],
  ["ID cards", "Participants, volunteers and judges"],
  ["Notepad", "Not stated in the source — !!to be confirmed!! (Appendix A, item 3)"],
  ["A printed gdash ticket", "Not stated in the source — !!to be confirmed!! (Appendix A, item 3)"],
];

const AUDITORIUM_CHECK = [
  "Only the main entry open; every other door locked and closed",
  "Whole auditorium carpeted",
  "Auditorium masked with sheets or cloths (hackathon habitat)",
  "20 round tables",
  "100 chairs (5 around each table)",
  "40 bean bags (2 for each team), placed in between",
  "20 placards with team name and team ID, at the centre of each table",
  "20 flag stands: gIGNITE main flag, much smaller Gadgeon Smart Systems flag, IEEE SPS KC and IEEE FISAT SB logo flags",
  "20 power socket extensions with 5 points (one per team)",
  "20 snack stools, one near each table",
  "100 bottles of mineral water on the stools (5 per stool)",
  "Wi-Fi routers placed wherever needed, stable and distributed",
  "Hackathon Control Desk: long horizontal table at the front of the auditorium",
  "Stress-free zone to the left of the control desk: carrom, foosball, table tennis, guitar",
  "Snack zone to the right of the control desk: midnight snacking items, water, coffee maker",
  "Main stage: main LED wall (200 sq ft)",
  "Main stage: side LED walls (70 sq ft) to the left and right of the main LED wall",
  "Main stage: guest chairs and a small teapoy",
  "Speakers (can be hanging speakers)",
];

const DESIGN_CHECK = [
  "T-shirt",
  "Stickers",
  "Laptop sleeve",
  "File and pen",
  "ID cards (participants, volunteers and judges)",
  "Notepad",
  "Printed gdash ticket",
  "Certificates for all 100 participants",
  "Cheques",
  "Every other design item needed",
];

const MENTOR_FILE = ["Judging and mentor guidelines", "Judging sheet", "Judging criteria overview"];

const CLOSING_CHECK = ["Cheques with team names written", "Medals", "Trophies", "Winner certificates"];

const FISAT_CHECK = [
  "Required permissions for use of the venue and the surrounding area",
  "Smooth availability of guest rooms",
  "Smooth availability of Wi-Fi / internet tech support",
  "Smooth availability of electrical support",
  "Availability of the conference room",
  "Availability of the Idea Lab",
  "Availability of the canteen",
  "Availability of the power nap rooms",
  "Free space for the registration desks near the auditorium, specifically under the college car shed near the auditorium if possible",
  "A small ambulance or pickup vehicle ready near the auditorium for any emergency",
  "Use of the canteen at food timings",
  "Buses towards city points such as Angamaly after the event",
];

// ---- committees ---------------------------------------------------------------
const STD_LEAD = "One Gadgeon professional and one IEEE SPS KC professional; under them, a student lead volunteer leads the committee";
const NAMES = `${TBC} (Appendix A, item 2)`;
const committee = (name, role, reportsTo, ledBy, resp, src) => [
  h2(name, src),
  tbl("Item:22|Detail:78", [
    ["Role", role],
    ["Reports to", reportsTo],
    ["Led by", ledBy],
    ["Names", NAMES],
  ]),
  h3("Responsibilities"),
  ul(resp),
];
const UNDER_OPS = "Operations committee";

// ---------------------------------------------------------------------------
export const CONTENT = [
  // ===== FRONT MATTER =====
  {
    t: "cover",
    title: "gIGNITE Hackathon Blueprint",
    subtitle: "24-hour hackathon",
    lines: ["FISAT, Angamaly", "16–17 January 2027"],
    version: "v1.0",
    date: BUILD_DATE,
    rows: [
      ["Venue", "FISAT, Angamaly"],
      ["Event dates", "16–17 January 2027"],
    ],
    src: ["6.1 Name: gIGNITE, 24-hour hackathon", "6.1 Venue: FISAT, Angamaly"],
  },

  { t: "front", title: "Contents", short: "Contents", toc: false },
  { t: "toc" },

  {
    t: "front",
    title: "At a glance",
    short: "At a glance",
    lead: "gIGNITE is a 24-hour hackathon at FISAT, Angamaly, on 16–17 January 2027.",
    src: ["6.1 Name: gIGNITE, 24-hour hackathon", "6.1 Venue: FISAT, Angamaly"],
  },
  {
    t: "tiles",
    tiles: [
      ["24 h", "hacking, 12:00 PM to 12:00 PM next day"],
      ["20", "teams at 20 round tables (T01–T20)"],
      ["12", "mentors in 4 panels of 3"],
      ["3", "evaluation phases, then a final round"],
    ],
  },
  tbl(
    "Key fact:32|Detail:68",
    [
      ["Event", "gIGNITE, 24-hour hackathon"],
      ["Venue", "FISAT, Angamaly. Main venue: FISAT Auditorium"],
      ["Dates", "16–17 January 2027 (Saturday–Sunday)"],
      ["Day 0 (setup)", "Evening of Friday 15 January 2027"],
      ["Day 1", "Saturday 16 January 2027"],
      ["Day 2", "Sunday 17 January 2027"],
      ["Registration", "8:00 AM, Day 1"],
      ["Inauguration", "9:30 AM, Day 1 (1.5 hours maximum)"],
      ["Hacking", "24 hours, from 12:00 PM Day 1 to 12:00 PM Day 2"],
      ["Mentors", "12 mentors in 4 panels of 3"],
      ["Evaluation phases", "6:00 PM, 10:00 PM and 6:00 AM"],
      ["Final round", "1:00 PM – 3:00 PM, Day 2"],
      ["Closing ceremony", "3:30 PM, Day 2"],
      ["Departure", "4:30 PM, Day 2"],
    ],
    ["6.1 Dates: 16–17 January 2027; Day 0 Fri 15, Day 1 Sat 16, Day 2 Sun 17", "6.2 Main venue: FISAT Auditorium"],
  ),

  // ===== 1 ORGANISATION =====
  ch(1, "Organisation structure", "Organisation", "The committees work as a network under the core team and the Operations committee. The Mentor committee stands apart.", "6.10 Committees work as a network"),
  {
    t: "org",
    core: "Girish, Deepak, Tinu, Vishnu, Abhay, Sreehari, Dr. Sunil TT, Govind and Gregory",
    ops: "Tinu, Govind, Sreehari, Gregory, Vishnu and Abhay · all committees come under it",
    mentor: "Senior officials and professionals of Gadgeon and IEEE SPS KC · handles mentors and judging",
    committees: ["Registration", "Program", "Technical", "Ideation", "Hospitality", "Food", "Media", "Logistics", "Finance", "Safety & Security", "Power Nap", "Design"],
  },
  p("The dashed line shows the Ideation committee assisting the Mentor committee with reverification.", null, { size: 9.5 }),
  h2("gIGNITE core team", "6.10 Core team members"),
  p("Girish, Deepak, Tinu, Vishnu, Abhay, Sreehari, Dr. Sunil TT, Govind and Gregory."),
  p("All important discussions, decisions and meetings of the core team are held in the control room (FISAT Conference Room). Judging criteria, guidelines and final decisions rest with the gIGNITE core team and Gadgeon senior officials."),
  h2("Operations committee", "6.10 Operations committee members; all committees under it"),
  p("Second in the hierarchy. Members: Tinu, Govind, Sreehari, Gregory, Vishnu and Abhay. **All committees come under the Operations committee.**"),
  h2("How each committee is led", "6.10 Each committee: Gadgeon + IEEE SPS KC professionals, student lead"),
  ul([
    "Each committee has two professionals: **one representative from Gadgeon** and **one from IEEE SPS Kerala Chapter**.",
    "Under them, a **student lead volunteer** leads the committee.",
    "The student lead approaches the Gadgeon or SPS KC professional for all important decisions, and for guidance whenever needed.",
    "The committees work as a network.",
  ]),
  tbc(2),
  h2("Mentor committee: a separate entity", "6.10 Mentor committee: separate entity"),
  p("The Mentor committee is separate from the Operations committee and from every other committee. It is a separate entity of senior officials and professionals of Gadgeon and IEEE SPS KC, and it handles the mentors and the judging process flow fully. It consists only of mentors and core-team official professionals, and is headed by the Mentor Committee Head, an experienced professional. The Ideation committee assists it with all reverification, under the Mentor Committee Head's guidance."),

  // ===== 2 COMMITTEES =====
  ch(2, "Committees", "Committees", "Thirteen committees. Twelve come under the Operations committee; the Mentor committee is a separate entity."),
  co("note", "Each committee below (except the Mentor committee) has one Gadgeon professional and one IEEE SPS KC professional, with a student lead volunteer under them who leads the committee. The student lead goes to the professionals for all important decisions and for guidance whenever needed."),
  tbc(2),
  ...committee(
    "Registration committee",
    "Runs the 4 registration desks",
    UNDER_OPS,
    STD_LEAD,
    [
      "Runs the 4 registration desks, near the auditorium (under the college car shed if possible).",
      "At each desk: one volunteer scans every team member's ID card and checks attendance on gdash; a second volunteer verifies what the first saw on gdash and marks attendance manually on paper; a third volunteer gives the whole team its registration goodie kits (see Chapter 6).",
      "Registration runs 8:00 AM – 9:30 AM on Day 1 at the car shed desks, with goodie kits and breakfast (with the Food committee).",
    ],
    "6.11 Registration committee",
  ),
  ...committee(
    "Program committee",
    "Inauguration and closing ceremony, including the MC",
    UNDER_OPS,
    STD_LEAD,
    [
      "Inauguration and closing ceremony, including the MC.",
      "Day 1: inauguration on the main stage, 9:30 AM – 11:00 AM (1.5 hours maximum); buffer while teams settle at their tables, 11:00 AM – 11:30 AM; midnight activity at 12:00 AM (20–30 min).",
      "Day 2: in parallel with the final round, the Gadgeon session (1:00 PM – 2:00 PM, with Gadgeon) and the IEEE SPS KC ice-breaker (2:00 PM – 3:00 PM, with IEEE SPS KC) in the auditorium.",
      "Day 2: closing ceremony, MC-led, 3:30 PM – 4:30 PM (with the Logistics committee).",
    ],
    "6.11 Program committee",
  ),
  ...committee(
    "Technical committee",
    "Looks after all technical aspects",
    UNDER_OPS,
    STD_LEAD,
    [
      "Looks after all technical aspects of the hackathon.",
      "Hackathon Control Desk duties: tech volunteers at the long table at the front of the auditorium control lights, sound, what is shown on screen, the timer screen, media updates (Instagram stories and other updates), and every other technical task needed.",
      "9:00 AM (Day 1 schedule): submission reminder.",
      "12:00 PM Day 2: 24 hours end; submissions lock on gdash.",
    ],
    "6.11 Technical committee",
  ),
  ...committee(
    "Hospitality committee",
    "Looks after hospitality",
    UNDER_OPS,
    STD_LEAD,
    ["Looks after hospitality.", "Day 2, 4:30 PM: photo session; departure by college buses to Angamaly and city points (with the Safety & Security committee)."],
    "6.11 Hospitality committee",
  ),
  ...committee(
    "Food committee",
    "Food in the canteen and the snack zone",
    UNDER_OPS,
    STD_LEAD,
    [
      "Ensures food in the canteen (the food area, just near the auditorium).",
      "Marks food-token attendance in gdash.",
      "Looks after the snack zone, to the right of the control desk: Food committee volunteers coordinate it.",
      "Day 1: registration-time breakfast (8:00 AM – 9:30 AM, with Registration); lunch at the canteen 1:00 PM – 2:00 PM; tea and snacks 4:30 PM; dinner 8:00 PM – 9:00 PM; midnight snacks at the snack zone 1:00 AM; breakfast 7:30 AM – 8:30 AM.",
      "Day 2: lunch 12:00 PM – 1:00 PM while shortlisted teams prepare for the final.",
    ],
    "6.11 Food committee",
  ),
  ...committee("Media committee", "Media outreach", UNDER_OPS, STD_LEAD, ["Looks after media outreach."], "6.11 Media committee"),
  h2("Mentor committee", "6.11 Mentor committee"),
  tbl("Item:22|Detail:78", [
    ["Role", "Handles the mentors and the judging process flow fully"],
    ["Reports to", "Separate entity: not under the Operations committee or any other committee"],
    ["Led by", "The Mentor Committee Head (an experienced professional)"],
    ["Members", "Only mentors and core-team official professionals: senior officials and professionals of Gadgeon and IEEE SPS KC"],
    ["Names", NAMES],
  ]),
  h3("Responsibilities"),
  ul([
    "Mentor round 1, 3:00 PM – 5:00 PM on Day 1.",
    "Evaluation phases 1, 2 and 3 (6:00 PM, 10:00 PM, 6:00 AM), each followed by the mentor discussion in the Idea Lab (Chapter 8).",
    "Shortlist decided in the control room by 11:30 AM on Day 2, with the core team; shortlisted teams told so they can prepare.",
    "Final round, 1:00 PM – 3:00 PM on Day 2, and final tabulation in the control room, 3:00 PM – 3:30 PM (with Logistics, who hand out the certificates meanwhile).",
    "Collects the file of any mentor or judge who leaves, and later places it in the conference room (control room).",
    "Mentor committee volunteers ensure no mark sheet is missed.",
    "Verifies the cheques, medals, trophies and winner certificates prepared by the Logistics committee.",
  ]),
  ...committee(
    "Ideation committee",
    "Assists the Mentor committee with all reverification",
    `${UNDER_OPS}; works under the Mentor Committee Head's guidance when assisting the Mentor committee`,
    STD_LEAD,
    ["Assists the Mentor committee with all reverification, under the Mentor Committee Head's guidance."],
    "6.11 Ideation committee",
  ),
  ...committee(
    "Logistics committee",
    "All ground logistics",
    UNDER_OPS,
    STD_LEAD,
    [
      "Looks after all ground logistics.",
      "Ensures all needed certificates, cheques, file holders, notepads and pens are placed properly and given to each mentor or judge.",
      "Prepares cheques (with team names written), medals, trophies and winner certificates for the closing ceremony; the Mentor committee verifies them.",
      "Day 2, 3:00 PM – 3:30 PM: hard-copy certificates handed to all participants during the final tabulation; 3:30 PM – 4:30 PM closing ceremony (with Program).",
    ],
    "6.11 Logistics committee",
  ),
  ...committee(
    "Finance committee",
    "Finance approvals and transactions",
    UNDER_OPS,
    STD_LEAD,
    ["Finance approvals and transactions.", "All bills and receipts must be approved and documented in the gdash platform and in a Google Doc kept by the treasurer (Chapter 11)."],
    "6.11 Finance committee",
  ),
  ...committee(
    "Safety & Security committee",
    "Safety and security of participants",
    UNDER_OPS,
    STD_LEAD,
    [
      "Safety and security of participants.",
      "Each team is assigned one volunteer, who checks the team is present and helps with any support it needs. Support can also be requested through gdash.",
      "Volunteers at the entry of the south quadrangle, which is isolated, closed off and well lit all night.",
      "Day 1, 9:30 PM: shift change to night crew; south quadrangle closed off.",
      "Quiet hours 2:00 AM – 5:00 AM (with the Power Nap committee).",
      "Day 2, 4:30 PM: photo session and departure by college buses (with Hospitality).",
    ],
    "6.11 Safety & Security committee",
  ),
  ...committee(
    "Power Nap committee",
    "The volunteers assigned to the power nap rooms",
    UNDER_OPS,
    STD_LEAD,
    [
      "Two volunteers at each power nap room, on a 2-hour rotation (can be scheduled using gdash).",
      "Check on participants who take a power nap and mark each one in gdash; gdash then notifies the committee to call the participant back when their power nap time is over.",
      "Quiet hours 2:00 AM – 5:00 AM: power nap rooms open (with Safety & Security).",
    ],
    "6.11 Power Nap committee",
  ),
  tbc(4),
  ...committee(
    "Design committee",
    "All design items",
    UNDER_OPS,
    STD_LEAD,
    ["Designs all the goodies, certificates, cheques and other design items needed (Chapter 7).", "Everything in the goodie kit must be designed by the Design committee."],
    "6.11 Design committee",
  ),

  // ===== 3 VENUES =====
  ch(3, "Venues at FISAT", "Venues", "Where everything happens on campus. The map is a schematic; the table that follows it is the reference."),
  {
    t: "image",
    toc: true,
    file: "assets/gignite-area-map.png",
    landscape: true,
    title: "Hackathon area map",
    caption: "gIGNITE hackathon area map · FISAT, Angamaly · schematic, not to scale",
  },
  h2("Venue table", null, { newPage: true }),
  tbl(
    "Venue:20|Where at FISAT:30|Used for:50",
    [
      ["Main venue", "FISAT Auditorium", "The hackathon itself (Chapter 4)"],
      [
        "Control room",
        "FISAT Conference Room (also called the conference hall; it is the same room)",
        "All evaluation tabulation and discussion regarding the final round. All important discussions, decisions and meetings of the core team. Day 2 final round (1:00 PM – 3:00 PM) and final tabulation",
      ],
      ["Mentor discussion room", "FISAT Idea Lab", "Mentors' discussion after every evaluation phase"],
      ["Power nap room (boys)", "FISAT EC Seminar Hall, first floor", "Power naps. Two volunteers, 2-hour rotation"],
      ["Power nap room (girls)", "EI classroom, ground floor, in the south quadrangle", "Power naps. Two volunteers, 2-hour rotation"],
      ["Food area", "Canteen, just near the auditorium", "Meals"],
      ["Guest rooms", "Near the auditorium", "For guests and mentors to have a quick freshen-up and a power nap if needed, with beds for resting"],
      ["Electric & tech support", "Just in front of the auditorium", "Electric and tech support"],
      ["Registration desks", "Near the auditorium; if possible under the college car shed near the auditorium", "The 4 registration desks (Chapter 6)"],
    ],
    [
      "6.2 Main venue: FISAT Auditorium",
      "6.2 Control room: FISAT Conference Room (= conference hall); tabulation, final-round discussion, core-team meetings",
      "6.2 Mentors' discussion room: FISAT Idea Lab",
      "6.2 Food area: canteen near the auditorium",
      "6.2 Guest rooms: near the auditorium, freshen-up and power nap, beds",
      "6.2 Electric & tech support: just in front of the auditorium",
      "6.2 Registration desks: near the auditorium, under the car shed if possible",
    ],
  ),
  h2("Security rules: south quadrangle and power nap rooms", "6.2 Power nap rooms: EC Seminar Hall (boys, first floor); EI classroom (girls, ground floor, south quadrangle); south quadrangle rules; 2 volunteers per room, 2-hour rotation via gdash"),
  co("rule", [
    "The south quadrangle (where the girls' power nap room, the EI classroom, is) is **isolated, closed off and well lit all night**.",
    "Volunteers from the Safety & Security team stand at its entry.",
    "It is closed off at 9:30 PM on Day 1, at the shift change to the night crew.",
  ]),
  co("rule", [
    "**Two volunteers at each power nap room**, on a **2-hour rotation**. The rotation can be scheduled using the gdash platform.",
    "Boys: FISAT EC Seminar Hall, first floor. Girls: EI classroom, ground floor, south quadrangle.",
  ]),

  // ===== 4 AUDITORIUM =====
  ch(4, "Inside the auditorium", "Auditorium", "The FISAT Auditorium is the hackathon habitat: 20 team tables, the control desk, two zones and the main stage."),
  {
    t: "image",
    toc: true,
    file: "assets/gignite-auditorium-plan.png",
    landscape: false,
    title: "Auditorium floor plan",
    caption: "FISAT Auditorium floor plan · schematic, not to scale",
  },
  h2("Entry and doors", "6.3 Rectangular auditorium; only main entry open; other doors locked", { newPage: true }),
  co("rule", "The auditorium is rectangular. **Only the main entry is open at all times; every other door is locked and closed.**"),
  h2("Carpet and sheets", "6.3 Carpeted and masked with sheets or cloths (hackathon habitat)"),
  p("The whole auditorium is carpeted and masked with sheets or cloths, to isolate it into a hackathon habitat for participants."),
  h2("Team area", [
    "6.3 20 round tables, 100 chairs, 40 bean bags (2 per team)",
    "6.3 Placard with team name and ID; flag platform (gIGNITE, Gadgeon, IEEE SPS KC, IEEE FISAT SB)",
    "6.3 One 5-point power extension per team",
    "6.3 20 snack stools, one per table, 5 bottles of mineral water each",
  ]),
  ul([
    "20 round tables with 100 chairs around them, and 40 bean bags in between: two bean bags for each team.",
    "Each round table has a proper placard with the team name and team ID at the centre, with a small flag platform holding the gIGNITE main flag, a much smaller Gadgeon Smart Systems flag, and IEEE SPS KC and IEEE FISAT SB logo flags.",
    "Each team has a power socket extension with 5 points.",
    "20 snack stools, one placed near each table, where the team can keep its snacks. Each snack stool holds 5 bottles of mineral water.",
  ]),
  h3("Per-team setup"),
  tbl("Qty:12|Item:88", [
    ["1", "Round table"],
    ["5", "Chairs"],
    ["2", "Bean bags"],
    ["1", "Placard with team name and team ID"],
    ["1", "Flag stand: gIGNITE main flag, smaller Gadgeon Smart Systems flag, IEEE SPS KC and IEEE FISAT SB logo flags"],
    ["1", "Power extension with 5 points"],
    ["1", "Snack stool with 5 bottles of mineral water"],
  ]),
  h3("Auditorium totals"),
  tbl("Qty:12|Item:88", [
    ["20", "Round tables"],
    ["100", "Chairs"],
    ["40", "Bean bags"],
    ["20", "Snack stools"],
    ["100", "Bottles of mineral water on the stools"],
    ["20", "Power extensions"],
    ["20", "Placards"],
    ["20", "Flag stands"],
  ]),
  h2("Wi-Fi routers", "6.3 Wi-Fi routers placed as needed, stable and distributed"),
  p("Wi-Fi routers are placed wherever needed, stable and distributed, so every team gets internet as needed."),
  h2("Hackathon Control Desk", "6.3 Hackathon Control Desk and its duties"),
  p("A long horizontal table at the front of the auditorium, where a set of tech volunteers (Technical committee) sit and control all technical aspects of the hackathon:"),
  ck(["Lights", "Sound", "What is shown on screen", "The timer screen", "Media updates (Instagram stories and other updates)", "Every other technical task needed"]),
  h2("Stress-free zone", "6.3 Stress-free zone and its rules"),
  p("To the **left** of the control desk. Team members can play carrom, foosball or table tennis. The zone also has a guitar to play for a brain refresh."),
  co("rule", ["Play for a **maximum of 10 minutes**.", "You **cannot play again within 1 hour**."]),
  h2("Snack zone", "6.3 Snack zone"),
  p("To the **right** of the control desk. Midnight snacking items, water and a coffee maker as needed. Food committee volunteers coordinate it. Midnight snacks are served here at 1:00 AM."),
  h2("Main stage", "6.3 Main stage: LED walls, guest chairs, teapoy, inauguration, timer screen, hanging speakers"),
  tbl("Element:30|Detail:70", [
    ["Main LED wall", "One, 200 sq ft"],
    ["Side LED walls", "70 sq ft, to the left and right of the main LED wall"],
    ["Seating", "Usual guest chairs and a small teapoy"],
    ["Used for", "The inauguration and the timer screen"],
    ["Speakers", "Can be hanging speakers"],
  ]),

  // ===== 5 SCHEDULE =====
  ch(5, "Event schedule", "Schedule", "Hacking runs 12:00 PM Day 1 to 12:00 PM Day 2. The inauguration gets 1.5 hours at most, and the final round runs in parallel with sessions so non-shortlisted teams stay till the end.", "6.7 Schedule notes: hacking 12 PM–12 PM; inauguration 1.5 h max; final round in parallel"),
  tbl("Day:22|Date:78", [
    ["Day 0", "Friday 15 January 2027: setup, the evening before"],
    ["Day 1", "Saturday 16 January 2027"],
    ["Day 2", "Sunday 17 January 2027"],
  ], "6.1 Dates: 16–17 January 2027; Day 0 Fri 15, Day 1 Sat 16, Day 2 Sun 17"),
  h2("Day 0 — Friday 15 January 2027 (evening before)", "6.7 Day 0 table"),
  tbl("Time:22|Activity:52|Owner:26", [
    ["2:00 PM – 7:00 PM", "Venue setup: tables, power, Wi-Fi, signage, branding", "Operations committee"],
    ["7:00 PM", "Full dry run: check-in, QR meal scan, stage, sound", "All student leads"],
    ["8:30 PM", "Leads' final briefing", "Core team"],
  ]),
  h2("Day 1 — Saturday 16 January 2027", "6.7 Day 1 table", { newPage: true }),
  tbl("Time:22|Activity:52|Owner:26", [
    ["7:00 AM", "Volunteers report; shift A briefing; breakfast for volunteers", "Operations committee"],
    ["8:00 AM – 9:30 AM", "Registration at the car shed desks; goodie kits; breakfast", "Registration, Food"],
    ["9:30 AM – 11:00 AM", "Inauguration on the main stage (1.5 hours maximum)", "Program"],
    ["11:00 AM – 11:30 AM", "Buffer; teams settle at their tables", "Program"],
    ["11:30 AM – 12:00 PM", "Core-team briefing on the whole 24-hour process", "Core team"],
    ["12:00 PM", "Hacking starts", "All"],
    ["1:00 PM – 2:00 PM", "Lunch at the canteen", "Food"],
    ["3:00 PM – 5:00 PM", "Mentor round 1", "Mentor committee"],
    ["4:30 PM", "Tea and snacks", "Food"],
    ["6:00 PM", "Evaluation phase 1, then mentor discussion in the Idea Lab", "Mentor committee"],
    ["8:00 PM – 9:00 PM", "Dinner", "Food"],
    ["9:30 PM", "Shift change to night crew; south quadrangle closed off", "Safety & Security"],
    ["10:00 PM", "Evaluation phase 2, then mentor discussion", "Mentor committee"],
    ["12:00 AM", "Midnight activity (20–30 min)", "Program"],
    ["1:00 AM", "Midnight snacks at the snack zone", "Food"],
    ["2:00 AM – 5:00 AM", "Quiet hours; power nap rooms open", "Power Nap, Safety & Security"],
    ["6:00 AM", "Evaluation phase 3, then mentor discussion", "Mentor committee"],
    ["7:30 AM – 8:30 AM", "Breakfast", "Food"],
    ["9:00 AM", "Submission reminder", "Technical"],
  ]),
  co("note", "Hacking runs through the night without a break, so the Day 1 rows from 12:00 AM to 9:00 AM fall in the early hours of Sunday 17 January. Chapter 8 calls the 6:00 AM evaluation phase \"Day 2\"; it is the same 6:00 AM slot."),
  h2("Day 2 — Sunday 17 January 2027", "6.7 Day 2 table", { newPage: true }),
  tbl("Time:22|Activity:52|Owner:26", [
    ["By 11:30 AM", "Shortlist decided in the control room; shortlisted teams told so they can prepare", "Mentor committee, core team"],
    ["12:00 PM", "24 hours end; submissions lock on gdash", "Technical"],
    ["12:00 PM – 1:00 PM", "Lunch; shortlisted teams prepare for the final", "Food"],
    ["1:00 PM – 3:00 PM", "Final round: shortlisted teams and main judges only, in the conference hall (control room)", "Mentor committee"],
    ["1:00 PM – 2:00 PM", "In parallel, auditorium: Gadgeon session on the new AI era, job-ready skills and company culture", "Program, Gadgeon"],
    ["2:00 PM – 3:00 PM", "In parallel, auditorium: ice-breaker by IEEE SPS Kerala Chapter (at least 30 minutes)", "Program, IEEE SPS KC"],
    ["3:00 PM – 3:30 PM", "Final tabulation in the control room; hard-copy certificates handed to all participants meanwhile", "Mentor committee, Logistics"],
    ["3:30 PM – 4:30 PM", "Closing ceremony, MC-led", "Program, Logistics"],
    ["4:30 PM", "Photo session; departure by college buses to Angamaly and city points", "Hospitality, Safety & Security"],
  ]),
  tbc(1),
  co("decision", "**Why the final round runs in parallel:** if it were held in front of all teams, teams that feel they are not shortlisted would start leaving. So only the shortlisted teams and the main judges go to the conference hall, while the other participants attend the Gadgeon session and then the IEEE SPS KC ice-breaker in the auditorium. Hard-copy certificates during the tabulation window also keep everyone until the closing ceremony.", { src: "6.7 Why the final round runs in parallel" }),
  h2("24 hours on one page", null, { newPage: true }),
  {
    t: "timeline",
    events: [
      { t: 0, time: "12:00 PM", text: "Hacking starts", cat: "ops" },
      { t: 1, end: 2, time: "1:00–2:00 PM", text: "Lunch at the canteen", cat: "food" },
      { t: 3, end: 5, time: "3:00–5:00 PM", text: "Mentor round 1", cat: "mentor" },
      { t: 4.5, time: "4:30 PM", text: "Tea and snacks", cat: "food" },
      { t: 6, time: "6:00 PM", text: "Evaluation phase 1, then mentor discussion (Idea Lab)", cat: "mentor" },
      { t: 8, end: 9, time: "8:00–9:00 PM", text: "Dinner", cat: "food" },
      { t: 9.5, time: "9:30 PM", text: "Shift change to night crew; south quadrangle closed off", cat: "ops" },
      { t: 10, time: "10:00 PM", text: "Evaluation phase 2, then mentor discussion", cat: "mentor" },
      { t: 12, time: "12:00 AM", text: "Midnight activity (20–30 min)", cat: "ops" },
      { t: 13, time: "1:00 AM", text: "Midnight snacks at the snack zone", cat: "food" },
      { t: 14, end: 17, time: "2:00–5:00 AM", text: "Quiet hours; power nap rooms open", cat: "quiet" },
      { t: 18, time: "6:00 AM", text: "Evaluation phase 3, then mentor discussion", cat: "mentor" },
      { t: 19.5, end: 20.5, time: "7:30–8:30 AM", text: "Breakfast", cat: "food" },
      { t: 21, time: "9:00 AM", text: "Submission reminder", cat: "ops" },
      { t: 23.5, time: "By 11:30 AM", text: "Shortlist decided in the control room", cat: "mentor" },
      { t: 24, time: "12:00 PM", text: "24 hours end; submissions lock on gdash", cat: "ops" },
    ],
  },

  // ===== 6 REGISTRATION =====
  ch(6, "Registration", "Registration", "Four registration desks near the auditorium, 8:00 AM – 9:30 AM on Day 1. Three volunteers at each desk, three steps for every team."),
  h2("The desks", "6.2 Registration desks: near the auditorium, under the car shed if possible"),
  ul([
    "**4 registration desks**, run by the Registration committee.",
    "Near the auditorium; if possible under the college car shed near the auditorium. FISAT is asked for this space (Chapter 13).",
    "Registration runs 8:00 AM – 9:30 AM on Day 1, with goodie kits and breakfast.",
  ]),
  h2("At each desk: three volunteers, three steps", "6.4 4 registration desks; 3 volunteers per desk (scan, verify on paper, give kits)"),
  p("The same three steps run at each of the 4 desks, for every team:"),
  {
    t: "flow",
    steps: [
      "**Volunteer 1 — scan.** Scans every team member's ID card and checks attendance on the gdash platform.",
      "**Volunteer 2 — verify.** Verifies what the first volunteer saw on gdash and marks attendance manually on paper.",
      "**Volunteer 3 — kits.** Gives the whole team its registration goodie kits.",
    ],
  },
  h2("Registration goodie kit", "6.4 Registration goodie kit (7 items)"),
  p("Every item in the kit is designed by the Design committee (Chapter 7)."),
  tbc(3),
  tbl("Item:30|Who receives it:70", KIT),

  // ===== 7 DESIGN =====
  ch(7, "Design committee deliverables", "Design", "The Design committee designs all the goodies, certificates, cheques and every other design item needed.", "6.5 Design committee designs all goodies, certificates, cheques and other design items"),
  h2("Deliverables checklist", "6.5 Everything in the goodie kit designed by the Design committee"),
  p("Everything in the goodie kit must be designed by the Design committee."),
  ck(DESIGN_CHECK),
  h2("Certificates", "6.5 Certificates for all 100 participants, generated two days before, hard copies"),
  co("rule", [
    "The Design committee designs certificates for **all 100 participants**.",
    "All certificates are **generated two days before the event**, to hand out manually as **hard copies**.",
    "The hard copies are handed to all participants during the final tabulation, 3:00 PM – 3:30 PM on Day 2 (Logistics committee).",
  ]),
  h2("Scheduled thank-you mail", "6.5 Scheduled thank-you mail with certificates to team leaders"),
  p("A scheduled thank-you mail with certificates. The mail content is prepared and scheduled digitally, to be sent to **all team leaders** with the certificates of **all their team members**."),
  ck(["Thank-you mail content prepared", "Mail scheduled digitally to all team leaders", "Certificates of all team members attached"]),

  // ===== 8 MENTORING =====
  ch(8, "Mentoring, evaluation and judging", "Mentoring and judging", "Three evaluation phases by 12 mentors in 4 panels, the same careful process after every phase, then a final round and a verified final tabulation."),
  h2("Evaluation phases", "6.8 3 evaluation phases; 12 mentors, 4 panels of 3; 5 teams per panel (A–D)"),
  tbl("Phase:22|When:30|Then:48", [
    ["Mentor round 1", "3:00 PM – 5:00 PM, Day 1", "—"],
    ["Evaluation phase 1", "6:00 PM, Day 1", "Mentor discussion in the Idea Lab"],
    ["Evaluation phase 2", "10:00 PM, Day 1", "Mentor discussion"],
    ["Evaluation phase 3", "6:00 AM, Day 2", "Mentor discussion"],
  ]),
  h2("Panels", "6.8 3 evaluation phases; 12 mentors, 4 panels of 3; 5 teams per panel (A–D)"),
  p("12 mentors in 4 panels of 3 mentors each, with 5 teams allotted to each panel."),
  tbl("Panel:20|Mentors:20|Teams:20|Team IDs:40", [
    ["Panel A", "3", "5", "T01–T05"],
    ["Panel B", "3", "5", "T06–T10"],
    ["Panel C", "3", "5", "T11–T15"],
    ["Panel D", "3", "5", "T16–T20"],
  ]),
  h2("The mentor document holder file", "6.8 Mentor document holder file contents"),
  p("Every mentor gets a proper document holder file containing:"),
  ck(MENTOR_FILE),
  h2("After every phase", "6.8 After each phase (7 steps)"),
  {
    t: "flow",
    steps: [
      "All mentors come to the **Mentor discussion room** (FISAT Idea Lab), discuss their points and score together to avoid bias.",
      "The **Mentor Committee Head** (an experienced professional) rechecks and verifies that the mark sheets are legible.",
      "The Mentor Committee Head and the mentors **sign**.",
      "Each mentor's sheet is collected carefully into the **main document holder file**.",
      "The file is taken to the **control room** and placed safely.",
      "Mentor committee volunteers ensure **no mark sheet is missed**.",
      "Each mark sheet is entered **one by one into the gdash platform** in the control room.",
    ],
  },
  co("rule", "Every phase follows this same process.", { src: "6.8 Every phase follows the same process" }),
  p("The Ideation committee assists the Mentor committee with all reverification, under the Mentor Committee Head's guidance."),
  h2("File custody", "6.8 Personal file holders; never taken home; handed to Mentor committee if leaving"),
  co("rule", [
    "Mentors and judges have their own personal document file holders to store and use the judging resources.",
    "**Under no circumstances are the files taken home.**",
    "If a mentor or judge leaves, the file is handed to the Mentor committee and later placed in the conference room (control room).",
  ]),
  p("The Logistics committee ensures all needed certificates, cheques, file holders, notepads and pens are placed properly and given to each mentor or judge."),
  h2("Final round", "5.1 TBC: shortlisted teams and main judges"),
  ul([
    "By 11:30 AM on Day 2 the shortlist is decided in the control room (Mentor committee and core team), and shortlisted teams are told so they can prepare.",
    "12:00 PM – 1:00 PM: lunch; shortlisted teams prepare for the final.",
    "1:00 PM – 3:00 PM: final round, with shortlisted teams and main judges only, in the conference hall (control room). Run by the Mentor committee.",
  ]),
  tbc(1),
  h2("Final tabulation and verification", "6.8 Final tabulation entered correctly, re-verified at least twice, signed by Mentor Committee Head"),
  p("3:00 PM – 3:30 PM on Day 2, in the control room (all evaluation tabulation is done there)."),
  ck([
    "Final tabulation and evaluation entered correctly",
    "Re-verified (first time)",
    "Re-verified (second time) — at least two times in all",
    "Signed by the Mentor Committee Head",
  ]),
  co("rule", "Cheques with team names written, medals, trophies and winner certificates are made ready by the **Logistics committee** and verified by the **Mentor committee**.", { src: "6.8 Cheques, medals, trophies, winner certificates: Logistics prepares, Mentor committee verifies" }),
  h2("Final authority", "6.6 Judging authority: core team and Gadgeon senior officials"),
  co("decision", "Judging criteria, guidelines and final decisions all rest with the **gIGNITE core team** and **Gadgeon senior officials**."),

  // ===== 9 DAY 2 =====
  ch(9, "Day 2: final round, sessions and closing", "Day 2", "Sunday 17 January 2027: hacking ends at noon, the final round runs in parallel with sessions, then certificates, the closing ceremony and departure."),
  h2("Keeping every team engaged", "6.7 Why the final round runs in parallel"),
  tbl("Time:22|Conference hall (control room):39|Auditorium:39", [
    ["1:00 PM – 2:00 PM", "Final round: shortlisted teams and main judges only (Mentor committee)", "Gadgeon session on the new AI era, job-ready skills and company culture (Program, Gadgeon)"],
    ["2:00 PM – 3:00 PM", "Final round continues", "Ice-breaker by IEEE SPS Kerala Chapter, at least 30 minutes (Program, IEEE SPS KC)"],
  ]),
  co("decision", "If the final round were held in front of all teams, teams that feel they are not shortlisted would start leaving. So only the shortlisted teams and the main judges go to the conference hall, while the other participants attend the Gadgeon session and then the IEEE SPS KC ice-breaker in the auditorium."),
  h2("Tabulation window", "6.8 Final tabulation entered correctly, re-verified at least twice, signed by Mentor Committee Head"),
  p("**3:00 PM – 3:30 PM:** final tabulation in the control room (Mentor committee; entered correctly, re-verified at least two times, signed by the Mentor Committee Head). Meanwhile, hard-copy certificates are handed to all participants (Logistics). The certificates during the tabulation window also keep everyone until the closing ceremony."),
  h2("Closing ceremony", "6.11 Program committee"),
  tbl("Who:30|Role at the closing ceremony:70", [
    ["Program committee", "Runs the closing ceremony, 3:30 PM – 4:30 PM, MC-led"],
    ["Logistics committee", "Makes ready the cheques with team names written, medals, trophies and winner certificates"],
    ["Mentor committee", "Verifies the cheques, medals, trophies and winner certificates"],
    ["gIGNITE core team and Gadgeon senior officials", "Hold judging criteria, guidelines and final decisions"],
  ]),
  h2("Photo session and departure", "6.9 Buses towards city points such as Angamaly"),
  p("**4:30 PM:** photo session; departure by college buses to Angamaly and city points (Hospitality, Safety & Security). FISAT is asked for buses towards city points such as Angamaly after the event (Chapter 13)."),

  // ===== 10 COMMUNICATION =====
  ch(10, "Communication", "Communication", "Walkie-talkies for the people who lead, and calm words on air."),
  h2("Walkie-talkies", "6.12 Walkie-talkies for student leads and core team"),
  p("If possible, **all student leads and all core team members** carry walkie-talkies."),
  h2("Code language", "6.12 Code language to avoid panic"),
  co("rule", "Use code language wherever required, to avoid any panic."),

  // ===== 11 FINANCE =====
  ch(11, "Finance", "Finance", "The Finance committee handles finance approvals and transactions."),
  h2("Approvals and records", "6.11 Finance committee"),
  ul(["Finance approvals and transactions go through the Finance committee.", "All bills and receipts must be approved and documented in two places:"]),
  ck(["In the gdash platform", "In a Google Doc kept by the treasurer"]),
  co("rule", "No bill or receipt is complete until it is approved and documented in both gdash and the treasurer's Google Doc."),

  // ===== 12 SAFETY =====
  ch(12, "Safety & security", "Safety & security", "The Safety & Security committee looks after the safety and security of participants."),
  h2("One volunteer per team", "6.11 Safety & Security committee"),
  p("Each team is assigned **one volunteer**, who checks the team is present and helps with any support it needs."),
  h2("Support through gdash", "6.11 Safety & Security committee"),
  p("Support can also be requested through gdash."),
  h2("South quadrangle", "6.2 Power nap rooms: EC Seminar Hall (boys, first floor); EI classroom (girls, ground floor, south quadrangle); south quadrangle rules; 2 volunteers per room, 2-hour rotation via gdash"),
  co("rule", [
    "The south quadrangle, where the girls' power nap room (EI classroom, ground floor) is, is **isolated, closed off and well lit all night**.",
    "Volunteers from the Safety & Security team are posted **at its entry**.",
    "It is closed off at 9:30 PM on Day 1, at the shift change to the night crew.",
  ]),
  h2("Power nap rooms", "6.11 Power Nap committee"),
  ul([
    "Two volunteers at each power nap room, on a 2-hour rotation, which can be scheduled using gdash.",
    "They check on participants who take a power nap and mark each one in gdash; gdash notifies the Power Nap committee to call the participant back when their power nap time is over.",
    "Quiet hours 2:00 AM – 5:00 AM: power nap rooms open (Power Nap, Safety & Security).",
  ]),
  h2("Ambulance", "6.9 Small ambulance or pickup vehicle near the auditorium"),
  co("rule", "A small ambulance or pickup vehicle is kept ready near the auditorium for any emergency (requested from FISAT, Chapter 13)."),
  h2("Auditorium doors", "6.3 Rectangular auditorium; only main entry open; other doors locked"),
  p("Only the main entry of the auditorium is open at all times; every other door is locked and closed."),

  // ===== 13 FISAT =====
  ch(13, "Support needed from FISAT", "Support from FISAT", "What the college is asked to provide. Tick each item when FISAT confirms it."),
  h2("Checklist", [
    "6.9 Permissions for the venue and surrounding area",
    "6.9 Guest rooms, Wi-Fi/internet tech support, electrical support",
    "6.9 Conference room, Idea Lab, canteen, power nap rooms",
    "6.9 Space for registration desks, under the car shed if possible",
    "6.9 Small ambulance or pickup vehicle near the auditorium",
    "6.9 Use of the canteen at food timings",
    "6.9 Buses towards city points such as Angamaly",
  ]),
  ck(FISAT_CHECK),

  // ===== 14 CHECKLISTS =====
  ch(14, "Checklists", "Checklists", "One master checklist. Print it and tick each box by hand."),
  h2("Auditorium setup"),
  ck(AUDITORIUM_CHECK),
  h2("Goodie kit items"),
  ck(KIT.map(([item, who]) => (/Not stated/.test(who) ? item : `${item} (${who.toLowerCase()})`))),
  h2("Design deliverables"),
  ck([...DESIGN_CHECK, "Certificates generated two days before the event, as hard copies", "Thank-you mail with certificates scheduled to all team leaders"]),
  h2("Mentor files"),
  p("One document holder file for every mentor, containing:"),
  ck([...MENTOR_FILE, "Personal document file holder for every mentor and judge", "Main document holder file for collected mark sheets"]),
  h2("Closing ceremony items"),
  p("Made ready by the Logistics committee, verified by the Mentor committee:"),
  ck(CLOSING_CHECK),
  h2("Support from FISAT"),
  ck(FISAT_CHECK),

  // ===== APPENDICES =====
  app("A", "Items to confirm", "Open points. Write the decision, the owner and the date as each one is settled."),
  ...CONFIRM_ITEMS.map((it, i) => co("tbc", it.text, { label: `${i + 1}. ${it.title}`, fields: ["Decision", "Owner", "Date"], src: it.src })),

  app("B", "Glossary", "Terms used in this book."),
  tbl("Term:26|Meaning:74", [
    ["gdash", "The gIGNITE platform used for attendance, food tokens, power nap tracking, volunteer rotation scheduling, support requests, mark-sheet entry, submissions, and bill and receipt records"],
    ["Core team", "The gIGNITE core team: Girish, Deepak, Tinu, Vishnu, Abhay, Sreehari, Dr. Sunil TT, Govind and Gregory. Holds judging criteria, guidelines and final decisions with Gadgeon senior officials"],
    ["Operations committee", "Second in the hierarchy: Tinu, Govind, Sreehari, Gregory, Vishnu and Abhay. All committees come under it"],
    ["Mentor committee", "A separate entity of senior officials and professionals of Gadgeon and IEEE SPS KC (only mentors and core-team official professionals); handles the mentors and the judging process flow fully"],
    ["Mentor Committee Head", "The experienced professional who heads the Mentor committee; rechecks mark sheets, signs them and signs the final tabulation"],
    ["Ideation committee", "Assists the Mentor committee with all reverification, under the Mentor Committee Head's guidance"],
    ["Student lead", "The student volunteer who leads a committee under its Gadgeon and IEEE SPS KC professionals"],
    ["Panel", "A group of 3 mentors with 5 teams allotted: A T01–T05, B T06–T10, C T11–T15, D T16–T20"],
    ["Evaluation phase", "One of 3 rounds of evaluation (6:00 PM and 10:00 PM on Day 1, 6:00 AM on Day 2), each followed by the mentor discussion"],
    ["Final round", "1:00 PM – 3:00 PM on Day 2: shortlisted teams and main judges only, in the conference hall (control room)"],
    ["Final tabulation", "3:00 PM – 3:30 PM on Day 2 in the control room; entered correctly, re-verified at least two times, signed by the Mentor Committee Head"],
    ["Hackathon Control Desk", "Long table at the front of the auditorium where tech volunteers control lights, sound, screens, the timer screen and media updates"],
    ["Stress-free zone", "Left of the control desk: carrom, foosball, table tennis (10 minutes max, not again within 1 hour) and a guitar"],
    ["Snack zone", "Right of the control desk: midnight snacking items, water and a coffee maker; coordinated by Food committee volunteers"],
    ["Power nap room", "Rest room for participants: FISAT EC Seminar Hall, first floor (boys); EI classroom, ground floor, south quadrangle (girls)"],
    ["South quadrangle", "The isolated area with the girls' power nap room; closed off, well lit all night, with Safety & Security volunteers at its entry"],
    ["IEEE SPS KC", "IEEE Signal Processing Society (SPS) Kerala Chapter"],
    ["IEEE FISAT SB", "IEEE Student Branch of FISAT"],
  ]),
];
