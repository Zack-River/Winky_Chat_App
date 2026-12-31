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
  S <-- locked sound and pictures --> L[Call server, LiveKit]
  A -- passes, and who may stay --> L
  A -- locked notifications --> N[Push service of the browser's maker]
  N --> W[Service worker]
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

## A call

```mermaid
sequenceDiagram
  participant M as Mona's device
  participant S as Server
  participant O as Omar's device
  participant L as Call server
  M->>M: Make a key for this call
  M->>S: Start a call, with the key locked for each device
  S->>L: Open a room
  S-->>M: A pass for this room, valid for two minutes
  S-->>O: It rings
  O->>S: Answer
  S-->>O: A pass, and the locked key
  O->>O: Open the key, check that it belongs to this call
  M->>L: Sound and pictures, locked frame by frame
  L->>O: The same, still locked
```

The server decides who may be in a call, and the call server only carries it. When someone leaves the chat, signs out or loses a device, the server takes them out of the room. The devices that stay make a new key: the server takes the first one offered, and each device refuses a key that is older or made for another call.

A call that nobody answers ends after 45 seconds. News from the call server are only a hint: the server asks it who is really there, also every 15 seconds without any news. So a call ends even when a browser disappears.

## A message sent later

```mermaid
sequenceDiagram
  participant M as Mona's device
  participant S as Server
  participant O as Omar's device
  M->>S: The locked message, its key round and its time
  Note over M: May be off from here on
  opt Omar adds a device, or someone leaves
    S-->>M: The devices changed
    M->>S: The same message, locked for the devices of now
  end
  S->>S: Its time comes
  alt The key round is still right
    S->>S: Give it the next number, and take it off the list, in one step
    S-->>O: A message like any other
  else No device of Mona was on to lock it again
    S-->>M: Not sent, and why. Mona decides
  end
```

The server looks for due messages every three seconds. Each is claimed and sent in one database step, so two servers at once never send it twice, and it is either taken back or sent, never both.

## A promise

Anyone who may write in a chat can promise to do what a message says, by a time. Everyone there sees it under the message and in a list, until it is done or taken back. Only whoever promised can change it, and a message has one promise at a time.

It is a change to the message, so a device that was away receives it like an edit. The list comes from the server as whole locked messages, because a device may not hold one from long ago. When a message is deleted or disappears, its promise goes too, from the list on each device as well. A promise cannot be later than the moment its message disappears.

At the promised time the server reminds whoever promised, once, even in a muted chat. Marking the promise as reminded is one database step, so two servers at once send one reminder. If the server stops in that very moment, the reminder can be lost. The promise stays in the list, and says that it is late.

## A notification

The server sends it to every device where the person turned notifications on, and the device shows nothing while they have Winky in front of them. The server waits a moment first: whoever reads the message at once is not disturbed. The notice holds who wrote, in which chat, and how many messages wait. It cannot hold what was written, because the server does not know it.

The browser's maker carries it. It is locked for that one browser, so the maker sees that something came, and when, but not from whom. The server sends only to the known push services, never to another address a device may name.

## Catching up

Every chat has two counters. `lastNumber` grows with each message, and `lastChange` with each edit, reaction, vote, pin, promise or deletion. A device sends the two numbers it reached for each chat, and receives only what came after them. The live connection is a shortcut: if a number is missing in between, the device asks for the rest.

## Several servers

Any number of servers can share the work. A chat has one order because PostgreSQL gives the numbers, not the servers. News for a device on another server pass through Redis, and if one gets lost, the missing number shows it. So a server can stop at any time: its devices connect to another and ask for the rest. [Diagrams](DIAGRAMS.md#several-servers) show it, and [what was measured](MEASURED.md) says how much they carry.

The servers share one disk for the locked files. On several machines that must be a network disk. PostgreSQL and Redis run once each: if one of them stops, everybody waits until it is back.

A notification waits a second and a half before it leaves. When a server stops in that time, that notification is lost. The message is not.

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

It also sees when a message that waits should leave, that someone promised something about a message, by when and whether it is done, and for notifications an address at the browser's maker.

Of a call, it can see who is in it, from which device, when and for how long, and whether it is voice, video or a shared screen. The call server also sees internet addresses and how loud someone is, which it uses to show who speaks. Neither can hear the sound or see the pictures.

A person can always keep what they read before they were taken out, and anyone can photograph a screen. Encryption does not change that.

## Limits of this design

- The website itself comes from the server. Whoever controls it could send changed code to a browser. This is true of every encrypted chat in a browser.
- The server says who is in a group, so a dishonest one could add someone. Everyone would see them in the list. In a chat of two the app refuses.
- A dishonest server can hold messages back, repeat them or change their order. It cannot change what they say.
- An old message opened from the locked copy cannot prove who wrote it. The app marks it.
- The encryption library is made by the Matrix project. The way it is used here has not been reviewed by anyone independent.

## More

[Every diagram](DIAGRAMS.md): architecture, data flow, keys, signing in, files, groups, calls and several servers. [The database](DATABASE.md): every table, column and rule. [Security](SECURITY.md): what a review of the code found, and what is open. [Measured](MEASURED.md): how much it carries.
