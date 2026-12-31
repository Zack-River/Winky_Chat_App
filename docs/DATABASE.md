# The database

Written by `scripts/database-page.mjs` from `api/prisma/schema.prisma`. Do not edit.

PostgreSQL, 29 tables. Names ending in `_locked` hold text that a device locked and the server cannot open.

## All tables

```mermaid
erDiagram
  users |o--o{ audit_log : "actor"
  users |o--o{ audit_log : "user"
  chats ||--o{ backup_keys : "chat"
  key_backups ||--o{ backup_keys : "user"
  users ||--o{ blocks : "blocked"
  users ||--o{ blocks : "user"
  calls ||--o{ call_members : "call"
  users ||--o{ call_members : "user"
  devices |o--o{ call_members : "device"
  chats ||--o{ calls : "chat"
  users |o--o{ calls : "startedBy"
  users |o--o{ calls : "keyFrom"
  chats ||--o{ chat_changes : "chat"
  users |o--o{ chat_changes : "user"
  users |o--o{ chats : "createdBy"
  users ||--o{ contacts : "contact"
  users ||--o{ contacts : "user"
  devices ||--o{ device_mail : "fromDevice"
  devices ||--o{ device_mail : "toDevice"
  users ||--o{ devices : "user"
  chats ||--o{ files : "chat"
  messages |o--o{ files : "message"
  users |o--o{ files : "owner"
  users ||--o| identities : "user"
  chats |o--o{ invites : "chat"
  users ||--o{ invites : "createdBy"
  users ||--o| key_backups : "user"
  chats ||--o{ members : "chat"
  users ||--o{ members : "user"
  chats ||--o{ messages : "chat"
  messages |o--o{ messages : "answered"
  devices |o--o{ messages : "device"
  users |o--o{ messages : "sender"
  users ||--o{ one_time_codes : "user"
  devices ||--o{ one_time_keys : "device"
  users ||--o{ passkeys : "user"
  messages ||--o| pins : "message"
  users |o--o{ pins : "pinnedBy"
  messages ||--o{ poll_votes : "message"
  users ||--o{ poll_votes : "user"
  messages ||--o| promises : "message"
  users ||--o{ promises : "owner"
  devices ||--o| push_subscriptions : "device"
  messages ||--o{ reactions : "message"
  users ||--o{ reactions : "user"
  users |o--o{ reports : "answeredBy"
  users ||--o{ reports : "reported"
  users |o--o{ reports : "reporter"
  members ||--o{ scheduled_messages : "sender"
  devices ||--o{ scheduled_messages : "device"
  messages ||--o{ stars : "message"
  users ||--o{ stars : "user"
  users ||--o| two_step : "user"
```

## Accounts and devices

Who someone is, how they sign in, and which browsers they use.

```mermaid
erDiagram
  users ||--o{ passkeys : "user"
  users ||--o| two_step : "user"
  users ||--o{ one_time_codes : "user"
  users ||--o{ devices : "user"
  devices ||--o| push_subscriptions : "device"
  users |o--o{ audit_log : "actor"
  users |o--o{ audit_log : "user"
  users |o--o{ reports : "answeredBy"
  users ||--o{ reports : "reported"
  users |o--o{ reports : "reporter"
  users {
    int id PK
    varchar_30 username UK
    varchar_60 display_name
    varchar_160 about "may be empty"
    varchar_200 photo_path "may be empty"
    varchar_254 email UK "may be empty"
    timestamptz_6 email_confirmed_at "may be empty"
    varchar_200 password_hash "may be empty"
    userrole role
    char_2 language
    audience see_last_seen
    audience see_photo
    audience add_to_groups
    boolean read_receipts
    boolean words_to_emoji
    timestamptz_6 last_seen_at "may be empty"
    timestamptz_6 suspended_at "may be empty"
    varchar_300 suspended_reason "may be empty"
    timestamptz_6 deleted_at "may be empty"
    timestamptz_6 created_at
  }
  passkeys {
    int id PK
    int user_id FK
    bytes credential_id UK
    bytes public_key
    bigint sign_count
    varchar_60 name
    timestamptz_6 created_at
    timestamptz_6 last_used_at "may be empty"
  }
  two_step {
    int user_id PK, FK
    bytes secret_sealed
    timestamptz_6 confirmed_at "may be empty"
    int last_step "may be empty"
  }
  one_time_codes {
    int id PK
    int user_id FK
    varchar_20 purpose
    bytes code_hash UK
    timestamptz_6 expires_at "may be empty"
    timestamptz_6 used_at "may be empty"
  }
  devices {
    int id PK
    int user_id FK
    varchar_80 name
    bytes token_hash UK
    timestamptz_6 expires_at
    json public_keys "may be empty"
    timestamptz_6 last_seen_at
    timestamptz_6 signed_out_at "may be empty"
    timestamptz_6 created_at
  }
  push_subscriptions {
    int device_id PK, FK
    string endpoint UK
    json keys
    timestamptz_6 created_at
  }
  audit_log {
    int id PK
    int actor_id FK "may be empty"
    int user_id FK "may be empty"
    varchar_40 action
    json details
    timestamptz_6 created_at
  }
  reports {
    int id PK
    int reporter_id FK "may be empty"
    int reported_id FK
    varchar_20 reason
    string shown_text "may be empty"
    varchar_300 answer "may be empty"
    int answered_by FK "may be empty"
    timestamptz_6 answered_at "may be empty"
    timestamptz_6 created_at
  }
```

## Keys

Only public keys, and private ones that are locked before they arrive.

```mermaid
erDiagram
  users ||--o| identities : "user"
  devices ||--o{ one_time_keys : "device"
  devices ||--o{ device_mail : "fromDevice"
  devices ||--o{ device_mail : "toDevice"
  users ||--o| key_backups : "user"
  chats ||--o{ backup_keys : "chat"
  key_backups ||--o{ backup_keys : "user"
  identities {
    int user_id PK, FK
    json master
    json self_signing
    json user_signing
    timestamptz_6 updated_at
  }
  one_time_keys {
    int device_id PK, FK
    varchar_80 key_id PK
    json public_key
    boolean is_fallback
    boolean is_used
  }
  device_mail {
    bigint id PK
    int to_device FK
    int from_device FK
    varchar_80 client_id
    varchar_60 type
    json content
    timestamptz_6 created_at
  }
  key_backups {
    int user_id PK, FK
    int version
    json auth_data
    string secrets_locked
    timestamptz_6 updated_at
  }
  backup_keys {
    int user_id PK, FK
    int chat_id PK, FK
    varchar_80 session_id PK
    int first_index
    json data
  }
```

## People and chats

Who knows whom, and who is in which chat.

```mermaid
erDiagram
  users ||--o{ contacts : "contact"
  users ||--o{ contacts : "user"
  users ||--o{ blocks : "blocked"
  users ||--o{ blocks : "user"
  users |o--o{ chats : "createdBy"
  chats ||--o{ members : "chat"
  users ||--o{ members : "user"
  chats |o--o{ invites : "chat"
  users ||--o{ invites : "createdBy"
  contacts {
    int user_id PK, FK
    int contact_id PK, FK
    varchar_60 own_name "may be empty"
    boolean is_favourite
    timestamptz_6 created_at
  }
  blocks {
    int user_id PK, FK
    int blocked_id PK, FK
    timestamptz_6 created_at
  }
  chats {
    int id PK
    chatkind kind
    varchar_41 pair_key UK "may be empty"
    varchar_80 title "may be empty"
    varchar_300 about "may be empty"
    varchar_200 photo_path "may be empty"
    int last_number
    int last_change
    int key_round
    boolean only_admins_write
    boolean approve_joining
    int disappear_days "may be empty"
    int created_by FK "may be empty"
    timestamptz_6 created_at
    timestamptz_6 last_message_at "may be empty"
  }
  members {
    int chat_id PK, FK
    int user_id PK, FK
    memberrole role
    memberstate state
    int from_number
    int to_number "may be empty"
    int delivered_to
    int read_to
    int cleared_to
    timestamptz_6 muted_until "may be empty"
    timestamptz_6 pinned_at "may be empty"
    timestamptz_6 archived_at "may be empty"
    timestamptz_6 joined_at
  }
  invites {
    int id PK
    int chat_id FK "may be empty"
    int created_by FK
    bytes code_hash UK
    int uses_left "may be empty"
    timestamptz_6 expires_at "may be empty"
    timestamptz_6 ended_at "may be empty"
    timestamptz_6 created_at
  }
```

## Messages

The locked messages and everything that hangs on them.

```mermaid
erDiagram
  chats ||--o{ messages : "chat"
  messages |o--o{ messages : "answered"
  devices |o--o{ messages : "device"
  users |o--o{ messages : "sender"
  chats ||--o{ chat_changes : "chat"
  users |o--o{ chat_changes : "user"
  messages ||--o{ reactions : "message"
  users ||--o{ reactions : "user"
  messages ||--o| pins : "message"
  users |o--o{ pins : "pinnedBy"
  messages ||--o{ stars : "message"
  users ||--o{ stars : "user"
  messages ||--o{ poll_votes : "message"
  users ||--o{ poll_votes : "user"
  chats ||--o{ files : "chat"
  messages |o--o{ files : "message"
  users |o--o{ files : "owner"
  messages ||--o| promises : "message"
  users ||--o{ promises : "owner"
  members ||--o{ scheduled_messages : "sender"
  devices ||--o{ scheduled_messages : "device"
  messages {
    int chat_id PK, FK
    int number PK
    int sender_id FK "may be empty"
    int device_id FK "may be empty"
    uuid client_id
    messagekind kind
    int key_round
    string body_locked "may be empty"
    json details "may be empty"
    int reply_to FK "may be empty"
    int version
    timestamptz_6 sent_at
    timestamptz_6 edited_at "may be empty"
    timestamptz_6 deleted_at "may be empty"
    timestamptz_6 disappears_at "may be empty"
  }
  chat_changes {
    int chat_id PK, FK
    int number PK
    varchar_20 kind
    int message_number "may be empty"
    int user_id FK "may be empty"
    timestamptz_6 created_at
  }
  reactions {
    int chat_id PK, FK
    int message_number PK, FK
    int user_id PK, FK
    string emoji_locked
    timestamptz_6 created_at
  }
  pins {
    int chat_id PK, FK
    int message_number PK, FK
    int pinned_by FK "may be empty"
    timestamptz_6 created_at
  }
  stars {
    int user_id PK, FK
    int chat_id PK, FK
    int message_number PK, FK
    timestamptz_6 created_at
  }
  poll_votes {
    int chat_id PK, FK
    int message_number PK, FK
    int user_id PK, FK
    smallint choice PK
  }
  files {
    uuid id PK
    int owner_id FK "may be empty"
    int chat_id FK
    int message_number FK "may be empty"
    varchar_200 path UK
    int size_bytes
    bytes sha256
    timestamptz_6 uploaded_at "may be empty"
    timestamptz_6 created_at
  }
  promises {
    int chat_id PK, FK
    int message_number PK, FK
    int owner_id FK
    timestamptz_6 due_at
    timestamptz_6 done_at "may be empty"
    timestamptz_6 dropped_at "may be empty"
  }
  scheduled_messages {
    int id PK
    int chat_id FK
    int sender_id FK
    int device_id FK
    uuid client_id
    int key_round
    string body_locked
    timestamptz_6 send_at
    int sent_number "may be empty"
    varchar_40 failed_reason "may be empty"
    timestamptz_6 created_at
  }
```

## Calls

One running call for each chat, and who was in it.

```mermaid
erDiagram
  chats ||--o{ calls : "chat"
  users |o--o{ calls : "startedBy"
  users |o--o{ calls : "keyFrom"
  calls ||--o{ call_members : "call"
  users ||--o{ call_members : "user"
  devices |o--o{ call_members : "device"
  calls {
    uuid id PK
    int chat_id FK
    int started_by FK "may be empty"
    boolean with_video
    timestamptz_6 started_at
    timestamptz_6 ended_at "may be empty"
    callend end_reason "may be empty"
    string key_locked "may be empty"
    int key_number
    int key_round
    int key_from FK "may be empty"
  }
  call_members {
    int id PK
    uuid call_id FK
    int user_id FK
    int device_id FK "may be empty"
    timestamptz_6 joined_at
    timestamptz_6 left_at "may be empty"
  }
```

## Fixed values

| Name | Values |
| --- | --- |
| Audience | EVERYONE, CONTACTS, NOBODY |
| CallEnd | FINISHED, MISSED, DECLINED, FAILED |
| ChatKind | DIRECT, GROUP, SELF |
| MemberRole | OWNER, ADMIN, MEMBER |
| MemberState | REQUESTED, ACTIVE, LEFT, REMOVED |
| MessageKind | MESSAGE, WINK, POLL, PROMISE, CALL, SYSTEM |
| UserRole | MEMBER, ADMIN |

## Rules the database keeps itself

These hold even if the code is wrong. All of them, with the partial indexes, are in `api/prisma/migrations`.

| Rule | How |
| --- | --- |
| Two people have one chat, also when both start it at once | `chats.pair_key` is unique |
| A message has one place in its chat | Primary key `(chat_id, number)` |
| A message sent twice is stored once | Unique `(chat_id, client_id)` |
| An answer comes after what it answers | `reply_to < number` |
| A message deleted for everyone has no text left | `deleted_at` needs `body_locked` empty |
| A group has one owner | Unique partial index `members_one_owner` |
| Nobody has read more than they received | `read_to <= delivered_to` |
| A chat has one call at a time | Unique partial index `calls_one_at_a_time` |
| A person is in a call once | Unique partial index `call_members_once` |
| The key of a call goes when the call ends | `calls_key_while_running` |
| A device has one fallback key | Unique partial index `one_time_keys_fallback` |

## What is not used yet

`promises`, `scheduled_messages` and `push_subscriptions` are ready for the next step of the plan. No screen writes to them today. Reports are stored, but there is no screen to answer them. A call never ends as `FAILED` yet.
