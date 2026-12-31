# Winky in diagrams

[The database](DATABASE.md) has its own page, with every table and column. [How it works](HOW-IT-WORKS.md) explains the ideas in words.

1. [Who and what is around it](#who-and-what-is-around-it)
2. [What runs](#what-runs)
3. [Inside the server](#inside-the-server)
4. [Inside the app](#inside-the-app)
5. [Where data goes](#where-data-goes)
6. [Keys](#keys)
7. [Signing in](#signing-in)
8. [A person who is new](#a-person-who-is-new)
9. [Writing without the internet](#writing-without-the-internet)
10. [Catching up](#catching-up)
11. [A file](#a-file)
12. [Someone leaves a group](#someone-leaves-a-group)
13. [A call, from start to end](#a-call-from-start-to-end)
14. [A message sent later](#a-message-sent-later)
15. [A promise](#a-promise)
16. [A notification](#a-notification)
17. [Several servers](#several-servers)
18. [A server stops](#a-server-stops)
19. [How it is checked](#how-it-is-checked)

## Who and what is around it

```mermaid
flowchart LR
  P([Someone with a username]) -->|chats and calls| W[Winky]
  F([Their other devices]) -->|let in by the first| W
  W -->|links to confirm or reset| M[Email service]
  W -.->|gives nobody| N([A phone number])
```

An email address is optional. It is used only to confirm the address and to choose a new password.

## What runs

```mermaid
flowchart TB
  B[Browser] -->|page, API, live connection| WEB[web: the built app and a proxy]
  B <-->|locked sound and pictures, UDP or TCP| LK[livekit: call server]
  WEB -->|/api and the live connection| API[api: NestJS on Fastify]
  WEB -->|/livekit| LK
  API --> PG[(postgres: what must last)]
  API --> RD[(redis: what may be lost)]
  API --> FS[(files: locked files and photos)]
  API -->|rooms and passes| LK
  LK -->|signed news| API
  API --> ML[mail]
  API -->|locked notifications| PS[push service of the browser's maker]
  PS --> B
```

Each box is a container in `compose.yaml`. On a computer for development, `mail` is a mailbox that catches everything.

## Inside the server

An arrow means "uses".

```mermaid
flowchart TB
  account --> auth
  account --> live
  account --> mail
  auth --> mail
  auth --> database
  keys --> account
  keys --> live
  people --> auth
  live --> people
  live --> auth
  chats --> people
  chats --> live
  chats --> files
  files --> people
  files --> account
  calls --> chats
  calls --> live
  push --> chats
  push --> calls
  health --> database
```

| Part | What it does |
| --- | --- |
| `auth` | Joining, signing in, sessions, passkeys, the second step, limits, the safety log |
| `account` | My name, privacy, password, email, devices, deleting the account |
| `keys` | Public keys, letters between devices, the locked copy of chat keys |
| `people` | Finding someone, contacts, blocks, links, reports |
| `chats` | Chats, groups, messages and their changes, catching up, messages sent later, promises |
| `files` | Locked files, photos, and the cleaning round each minute |
| `live` | The live connection, and who is online |
| `calls` | Ringing, passes, the call's key, and how it ended |
| `push` | Notifications for devices where Winky is closed |

## Inside the app

```mermaid
flowchart TB
  subgraph Screens
    S[Chats, people, info, calls]
    T[talk.ts: sound and pictures, loaded only for a call]
  end
  subgraph Engine
    E[engine.ts: chats and what waits to leave]
    C[calls.ts: running calls and their keys]
    K[crypto.ts: locks and opens]
    A[api.ts: requests]
    ST[store.ts]
  end
  S --> E
  S --> C
  S --> T
  C --> E
  E --> K
  E --> A
  E --> ST
  C --> K
  C --> A
  ST --> DB[(IndexedDB: chats, held, messages, files, outbox, notes)]
  K --> KDB[(IndexedDB: keys)]
  T --> W[Worker that locks each frame]
```

## Where data goes

Orange is readable. Grey is locked, and only the devices of that chat can open it.

```mermaid
flowchart TB
  subgraph Sender
    T1[Text, file, vote, reaction]:::open --> L1[Lock]
  end
  L1 --> B1[Locked bytes]:::locked
  B1 --> API[Server]
  META[Who, which chat, when, how large]:::open --> API
  API --> PG[(PostgreSQL)]
  API --> FS[(Files)]
  API --> LIVE[Live connection]
  subgraph Receiver
    LIVE --> B2[Locked bytes]:::locked --> O[Open, and check who wrote it] --> T2[Text]:::open
    T2 --> IDX[Search words, kept on the device]:::open
  end
  classDef open fill:#ffb3a7,stroke:#231f33,color:#231f33
  classDef locked fill:#c9c5d6,stroke:#231f33,color:#231f33
```

| What | Can the server read it? | Where it stays |
| --- | --- | --- |
| Text, questions, choices, emoji of a reaction | No | PostgreSQL, locked |
| Pictures, files, voice notes, and their names | No | On disk, locked |
| Sound and pictures of a call | No | Nowhere |
| Private keys | No | The device, and a copy locked with the recovery key |
| Username, name, photo, contacts, group names | Yes | PostgreSQL and disk |
| Who wrote to whom, when, and how much | Yes | PostgreSQL |
| Which number someone chose in a vote | Yes | PostgreSQL |
| Who is online, limits, sign-in steps | Yes | Redis, for a short time |

## Keys

```mermaid
flowchart TB
  R[Recovery key, 56 characters, shown once] -->|opens| BK[Locked copy on the server]
  BK -->|holds| ID[My identity keys]
  BK -->|holds| CK[Keys of old messages]
  ID -->|signs| D1[Device 1]
  ID -->|signs| D2[Device 2]
  D1 -->|one letter for each device| CK2[Key of a chat, for one round]
  CK2 -->|locks| MSG[Messages]
  MSG -->|carry| FK[Key of a file]
  FK -->|opens| FILE[File]
  D1 -->|makes and sends locked| CALL[Key of a call]
  CALL -->|locks| FRAME[Each frame of sound and picture]
```

## Signing in

```mermaid
sequenceDiagram
  participant D as Browser
  participant S as Server
  participant R as Redis
  participant P as PostgreSQL
  D->>S: Username and password
  S->>R: Count this try
  alt Too many tries
    S-->>D: wait_a_little
  end
  S->>P: Find the person, compare the hash
  alt The second step is on
    S->>R: Keep a ticket for 5 minutes
    S-->>D: A code is needed
    D->>S: Ticket, and a code from the app or a backup code
  end
  S->>P: A new device, with only the hash of its token
  S-->>D: Cookie the page's code cannot read
  D->>S: My public keys
  Note over D,S: The device still has to be let in before it reads old chats
```

A passkey replaces the first two steps. Choosing a new password by email signs every device out.

## A person who is new

```mermaid
stateDiagram-v2
  [*] --> Asked: someone finds my username and writes
  Asked --> Talking: I accept
  Asked --> Refused: I refuse
  Asked --> Blocked: I block
  Talking --> Blocked: I block
  Blocked --> Talking: I take the block away
```

Until I accept, the other person cannot call me.

## Writing without the internet

```mermaid
stateDiagram-v2
  [*] --> Waiting: written, in the outbox
  Waiting --> Leaving: connected, and it is first in line
  Leaving --> Waiting: the connection broke
  Leaving --> Leaving: keys_changed, lock it again
  Leaving --> Sent: the server gave it a number
  Leaving --> Failed: refused for good
  Failed --> Waiting: try again
  Sent --> Delivered: on their device
  Delivered --> Read: they saw it
  Sent --> [*]: deleted, or its time is over
```

The message carries an id made on the device. If the answer is lost, sending it again returns the first number.

## Catching up

```mermaid
sequenceDiagram
  participant D as Device that was away
  participant S as Server
  D->>S: For each chat: last message 40, last change 12
  S-->>D: Messages 41 to 57, changes 13 to 15
  D->>D: Store the messages and "I hold up to 57" together
  S-->>D: Live: message 59
  D->>D: 58 is missing
  D->>S: What comes after 57?
  S-->>D: 58 and 59
```

## A file

```mermaid
sequenceDiagram
  participant A as Mona's device
  participant S as Server
  participant B as Omar's device
  A->>A: New key, lock the file
  A->>S: The locked bytes, under an id made here
  S->>S: Keep it only when all of it arrived
  A->>S: A locked message with the file's id, key, name and checksum
  S-->>B: The locked message
  B->>S: The file with this id
  S->>S: May this person read that message?
  S-->>B: The locked bytes
  B->>B: Compare the checksum, then open it
  Note over S: A file whose message never came is removed
```

## Someone leaves a group

```mermaid
sequenceDiagram
  participant A as Admin
  participant S as Server
  participant M as A member who is writing
  M->>M: Lock a message for round 4
  A->>S: Take Sara out
  S->>S: Round 5, Sara's place ends at message 57
  S-->>M: The chat changed
  M->>S: Message for round 4
  S-->>M: keys_changed
  M->>M: New key for those who are there now
  M->>S: Message for round 5
  S->>S: It becomes message 59
  Note over S: Sara's devices get neither the key nor the message
```

## A call, from start to end

```mermaid
stateDiagram-v2
  [*] --> Ringing: someone calls
  Ringing --> Talking: someone answers
  Ringing --> Missed: 45 seconds, or the caller is gone
  Ringing --> Declined: refused, in a chat of two
  Talking --> Talking: someone joins or leaves, new key if needed
  Talking --> Finished: one of two hangs up, or the last of a group leaves
  Missed --> [*]
  Declined --> [*]
  Finished --> [*]
```

Each end is written into the chat as a message, with how long the call was.

## A message sent later

```mermaid
stateDiagram-v2
  [*] --> Waiting: written, locked, with a time
  Waiting --> Waiting: other words, another time, or locked again for new devices
  Waiting --> Sent: its time comes, or "Send now"
  Waiting --> [*]: deleted by its writer
  Waiting --> NotSent: the devices changed and nobody locked it again, or its writer may not write there now
  NotSent --> Sent: "Send now"
  NotSent --> Waiting: a new time
  NotSent --> [*]: deleted by its writer
  Sent --> [*]
```

## A promise

```mermaid
stateDiagram-v2
  [*] --> Open: someone promises to do what a message says, by a time
  Open --> Open: another time
  Open --> Done: whoever promised says so
  Open --> TakenBack: whoever promised takes it back
  Done --> Open: a wrong press
  TakenBack --> Open: anyone in the chat promises it
  Open --> [*]: the message is deleted or disappears
```

At its time the server reminds whoever promised, once. A promise that is late stays open, and says that it is late.

## A notification

```mermaid
flowchart TB
  N[A new message, a call, or the time of my promise] --> W{Muted, or written by me?}
  W -->|yes| X[Nothing]
  W -->|no| R{Read within a moment on another device?}
  R -->|yes| X
  R -->|no| L[Lock it for this one browser] --> P[Push service]
  P -->|the browser is gone| F[Forget its address]
  P -->|busy for now| P
  P --> S{Winky in front of the person?}
  S -->|yes| X
  S -->|no| SHOW[Who and where, in their language]
  SHOW -->|pressed| O[The chat opens]
  SHOW -->|read on any device, once Winky runs here| C[It goes away]
```

## Several servers

`compose.servers.yaml` runs Winky as it would run for real: built, with several servers behind one door.

```mermaid
flowchart TB
  B1[Mona's browser] --> D[door: Caddy, the built app, one address]
  B2[Omar's browser] --> D
  D -->|the server with the fewest connections| A1[api 1]
  D --> A2[api 2]
  D --> A3[api 3]
  A1 --> PG[(postgres: one truth)]
  A2 --> PG
  A3 --> PG
  A1 <-->|news for devices on other servers| RD[(redis)]
  A2 <--> RD
  A3 <--> RD
  A1 --> FS[(one disk for locked files)]
  A2 --> FS
  A3 --> FS
```

No server remembers anything that another one needs. A device may send through one and listen on another.

| What | How several servers agree |
| --- | --- |
| The order of messages | The chat's row in PostgreSQL is held while a message gets its number |
| News to devices | Redis passes them on. A lost one is found by its missing number |
| Who is online | One list in Redis for each person, with every open connection |
| Limits | Counted in Redis, so asking another server does not help |
| Work by the clock | A lock in Redis, or a claim on the row in PostgreSQL. Each thing happens once |
| Signing out | Told to all servers, and each one also looks for itself every 45 seconds |

## A server stops

```mermaid
sequenceDiagram
  participant O as Omar's device
  participant D as Door
  participant A as Server 1
  participant B as Server 2
  Note over A: Gets the order to stop
  A-->>O: Goodbye
  A->>A: Finishes the requests it has
  O->>D: Connect again
  D->>B: Server 1 takes nothing new
  B-->>O: Ready
  O->>B: I have up to here. What did I miss?
  B-->>O: The rest
  A->>A: Leaves the database and Redis last
```

A message whose answer got lost is sent again with the same id, so it is stored once.

## How it is checked

```mermaid
flowchart LR
  PLAN[docs/PLAN.md: what must be true] --> API[Server tests, real PostgreSQL and Redis]
  PLAN --> DEV[Whole devices against a running server]
  PLAN --> SCR[Built app in a real browser, real call server]
  API --> STEP[scripts/step.mjs compares both lists]
  DEV --> STEP
  SCR --> STEP
  STEP --> OUT[docs/TESTS.md: the result of each case]
```

A case without a passing test fails the whole check. GitHub runs the same check on every push.
