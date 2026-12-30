# How Winky works

## The parts

```mermaid
flowchart LR
  subgraph Device
    S[Screens, React] --> E[Engine]
    E --> K[Keys, matrix-sdk-crypto]
    E --> D[(IndexedDB)]
  end
  E -- HTTPS --> A[API, NestJS]
  A -- WebSocket --> E
  A --> P[(PostgreSQL)]
  A --> R[(Redis)]
  A --> F[(Locked files)]
```

The engine (`web/src/engine`) knows nothing about screens. It holds the chats, the queue of what waits to leave, and the keys. The screens draw what it has, so an open app and one without a connection run the same code.

PostgreSQL holds everything that must last. Redis holds what may be lost: who is online, limits, and short sign-in steps.

## A message on its way

```mermaid
sequenceDiagram
  participant M as Mona's device
  participant S as Server
  participant O as Omar's device
  M->>M: Write to the queue, show it
  M->>S: Which devices do we both have?
  M->>S: The chat's key, locked for each device
  M->>S: The locked message, its id and key round
  alt Members changed since
    S-->>M: keys_changed
    M->>M: New key, lock it again
  else
    S->>S: Give it the next number
    S-->>M: Number and time
    S-->>O: The locked message
    O->>O: Open it, check who wrote it, keep it
    O->>S: Delivered, and later read
  end
```

## Catching up

Every chat has two counters. `lastNumber` grows with each message, and `lastChange` with each edit, reaction, vote, pin or deletion. A device sends the two numbers it reached for each chat, and receives only what came after them. The live connection is a shortcut: if a number is missing in between, the device asks for the rest.

## Letting a new device in

```mermaid
sequenceDiagram
  participant N as New device
  participant A as Approved device
  N->>A: May I come in? (through the server)
  A->>N: The person says it is them
  N->>A: Both work out the same seven pictures
  Note over N,A: The person compares them
  A->>N: Signs the device, and passes on the key of the locked copy
  N->>N: Opens the old chats
```

Without another device, the 56-character recovery key does the same. It is shown once and kept nowhere. Without either, the account starts again with new keys, and contacts are warned.

## What the server can see

It cannot read: message text, pictures, files, voice notes, poll questions and choices, which emoji someone reacted with, or the private keys.

It can see: usernames, names, profile photos and contacts, who is in which chat, group names, photos and descriptions, when messages are sent and how large they are, that someone reacted, and which number in a poll someone chose.

A person can always keep what they read before they were taken out, and anyone can photograph a screen. Encryption does not change that.

## Limits of this design

- The website itself comes from the server. Whoever controls it could send changed code to a browser. This is true of every encrypted chat in a browser.
- An old message opened from the locked copy cannot prove who wrote it. The app marks it.
- The encryption library is made by the Matrix project. The way it is used here has not been reviewed by anyone independent.

## The tables

```mermaid
erDiagram
  User |o--o{ AuditEntry : ""
  Chat ||--o{ BackupKey : ""
  KeyBackup ||--o{ BackupKey : ""
  User ||--o{ Block : ""
  Call ||--o{ CallMember : ""
  User ||--o{ CallMember : ""
  Chat ||--o{ Call : ""
  User |o--o{ Call : ""
  Chat ||--o{ ChatChange : ""
  User |o--o{ ChatChange : ""
  User |o--o{ Chat : ""
  User ||--o{ Contact : ""
  Device ||--o{ DeviceMail : ""
  User ||--o{ Device : ""
  Chat ||--o{ File : ""
  Message |o--o{ File : ""
  User |o--o{ File : ""
  User ||--o{ Identity : ""
  Chat |o--o{ Invite : ""
  User ||--o{ Invite : ""
  User ||--o{ KeyBackup : ""
  Chat ||--o{ Member : ""
  User ||--o{ Member : ""
  Chat ||--o{ Message : ""
  Message |o--o{ Message : ""
  Device |o--o{ Message : ""
  User |o--o{ Message : ""
  User ||--o{ OneTimeCode : ""
  Device ||--o{ OneTimeKey : ""
  User ||--o{ Passkey : ""
  Message ||--o{ Pin : ""
  User |o--o{ Pin : ""
  Message ||--o{ PollVote : ""
  User ||--o{ PollVote : ""
  Message ||--o{ Pledge : ""
  User ||--o{ Pledge : ""
  Device ||--o{ PushSubscription : ""
  Message ||--o{ Reaction : ""
  User ||--o{ Reaction : ""
  User |o--o{ Report : ""
  User ||--o{ Report : ""
  Member ||--o{ ScheduledMessage : ""
  Device ||--o{ ScheduledMessage : ""
  Message ||--o{ Star : ""
  User ||--o{ Star : ""
  User ||--o{ TwoStep : ""
```

The full model is in `api/prisma/schema.prisma`, and the rules the database enforces itself are in `api/prisma/migrations`.
