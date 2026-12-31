# Winky

A messenger for people who do not want to give out their phone number. Chats are locked on the sender's device and opened on the receiver's, so the server only carries them. It works without the internet, in Arabic and English.

![Winky on a computer](docs/pictures/computer.png)
![Winky on a phone, in English and Arabic](docs/pictures/phones.png)

This is a personal project. The people in the pictures are invented, and there is no public server yet.

## What it does

- **No number, no email.** A username, a name and a password are enough. People find each other by the full username, a link or a QR code. Someone new can only ask, and you accept, refuse or block.
- **Locked chats.** One-to-one and group chats are end-to-end encrypted: text, pictures, files, voice notes, polls and reactions.
- **Several devices.** A new device is let in by comparing seven pictures on both, or with a recovery key. Then it reads the old chats too.
- **Works offline.** The app opens, searches and writes without a connection. What you wrote leaves by itself later, once and in order.
- **Groups up to 256 people**, with admins, invite links, approval for new people, and polls.
- **The rest of a chat:** answers, edits, reactions, forwarding, pins, stars, disappearing messages, sent, delivered and read marks, and the wink.

## The hard parts

- **Members change while someone writes.** Every message names the key round it was written for. The server refuses one from an older round, and the device locks it again for the people who are in the group now. So whoever was taken out cannot read what comes next.
- **A device that was away.** Each chat keeps two counters, one for messages and one for changes to them. A device says how far it got and receives only the rest, even when messages arrived out of order.
- **Nothing twice.** Each message has an id made on the device. If the answer is lost and it is sent again, the server returns the first one.
- **A server that lies.** The tests also play a dishonest server that adds a device, moves a reaction to another message or swaps a file. The app refuses each one.

[How it is built](docs/HOW-IT-WORKS.md) has the diagrams, and exactly what the server can and cannot see.

## Tests

162 automated tests cover 130 planned cases, and all pass. GitHub runs the same check on every push.

[docs/PLAN.md](docs/PLAN.md) lists what must be true, and [docs/TESTS.md](docs/TESTS.md) the result of each case. They run against a real PostgreSQL and Redis. The screens run in a real browser, from a 320-pixel phone to a computer, in both languages, light and dark, with an accessibility check on each.

## Run it

You need Docker.

```sh
cp .env.example .env   # then fill in the two values
docker compose up
```

Open http://localhost:5273. The first start installs the packages, so it takes a few minutes. To talk to yourself, open a second browser or a private window. Emails sent by the app arrive at http://localhost:8125.

To run every check:

```sh
export COMPOSE_FILE=compose.yaml:compose.test.yaml
docker compose run --rm --no-deps web npm ci
sh scripts/check.sh 7
```

## Built with

TypeScript, NestJS on Fastify, PostgreSQL with Prisma, Redis, Socket.IO, React, IndexedDB, and [matrix-sdk-crypto](https://github.com/matrix-org/matrix-rust-sdk-crypto-wasm) for the encryption. I did not write my own cryptography.

## What is not there yet

- Voice and video calls, notifications, and messages sent later.
- Nobody independent has reviewed the security. Please do not trust it with something that could hurt you.

## Licence

All rights reserved. You may read the code, but not use, copy or publish it. See [LICENSE](LICENSE).
