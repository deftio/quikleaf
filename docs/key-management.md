# API key management

How quikleaf stores the API keys for hosted LLMs (Anthropic, OpenRouter, OpenAI, Groq …), how a chat request finds its key, and how to inspect, move or remove a key yourself. Local servers (Ollama, LM Studio, Docker Model Runner) need no key and none of this applies to them.

Short version:

- **The OS keychain is the default.** A key you type in Settings goes to macOS Keychain, Windows Credential Manager or the Secret Service keyring on Linux, encrypted by the OS and unlocked with your login.
- **One key per host.** A key is filed under the host it was saved for (`https://api.anthropic.com`) and is only ever sent to that host. Switching presets cannot send your Anthropic key to OpenRouter or to a local server.
- **The webview never holds a stored key.** The key is handed to the Rust backend once, on Save. After that the interface only learns whether a key is there; the backend reads it just before each request.
- **A `.env` file is the opt-in alternative**, for machines without a keychain or for people who manage keys in files. It is plain text; quikleaf writes it owner-only.
- **Nothing secret is in localStorage.** Before 1.2.9 the key was kept there in plain text. 1.2.9 moves an existing key into the keychain the first time it starts.

## Contents

- [Where keys live](#where-keys-live)
- [The keychain (default)](#the-keychain-default)
- [The `.env` file and `QUIKLEAF_API_KEY` (opt-in)](#the-env-file-and-quikleaf_api_key-opt-in)
- [How a request gets its key](#how-a-request-gets-its-key)
- [Moving from 1.2.8 and earlier](#moving-from-128-and-earlier)
- [Settings, step by step](#settings-step-by-step)
- [Inspecting and removing keys with the OS tools](#inspecting-and-removing-keys-with-the-os-tools)
- [Threat model: what this protects against and what it does not](#threat-model-what-this-protects-against-and-what-it-does-not)
- [Troubleshooting](#troubleshooting)
- [For developers](#for-developers)

## Where keys live

| Storage | Where | Protection | Chosen by |
|---|---|---|---|
| **OS keychain** (default) | macOS Keychain (login keychain), Windows Credential Manager (Windows Credentials), Secret Service on Linux (GNOME Keyring, KWallet, KeePassXC …) | Encrypted at rest by the OS, unlocked with your login session | Settings → LLM provider → Key storage → *OS keychain (recommended)* |
| **`QUIKLEAF_API_KEY` environment variable** | The environment quikleaf was started with | Whatever protects your shell profile or launcher | Key storage → *Environment or .env file* |
| **`.env` file** | The file you name in Settings, or `.env` in the app's config folder (below) | Plain text; quikleaf creates and rewrites it with mode `0600` (owner read/write only) on macOS and Linux | Key storage → *Environment or .env file* |

What quikleaf does keep in the webview's localStorage is not secret: the storage choice (`keyStorage`), the `.env` path (`envFile`), and `keyHosts`, the list of host origins that have a keychain key. Leaking that list tells someone which services you use, not your keys.

The default `.env` file is in the app's config folder:

| OS | Default `.env` path |
|---|---|
| macOS | `~/Library/Application Support/com.deftio.quikleaf/.env` |
| Linux | `~/.config/com.deftio.quikleaf/.env` (or `$XDG_CONFIG_HOME/com.deftio.quikleaf/.env`) |
| Windows | `%APPDATA%\com.deftio.quikleaf\.env` |

Settings shows the exact path for your machine as the placeholder of the *.env file* field.

## The keychain (default)

quikleaf uses the [`keyring`](https://crates.io/crates/keyring) crate (open-source-cooperative/keyring-rs, MIT/Apache-2.0), which talks to the platform's own credential store:

- **macOS**: Keychain Services, a *generic password* item in your login keychain.
- **Windows**: Credential Manager, a *generic credential*.
- **Linux and the BSDs**: the freedesktop Secret Service over D-Bus (pure Rust, `zbus`), in the default collection, usually the *login* keyring that unlocks when you log in.

Every key is one item:

| | Value |
|---|---|
| Service | `com.deftio.quikleaf` (the app's bundle identifier) |
| Account | `llm-api-key:<origin>`, e.g. `llm-api-key:https://api.anthropic.com` |

The **origin** is `scheme://host[:port]` of the host URL: lower-case host, default port dropped, path, query and any `user:password@` removed. `https://api.anthropic.com/v1/messages` and `https://API.anthropic.com:443` are the same origin; `http://api.anthropic.com` (no TLS) and `https://api.anthropic.com.evil.example` are not.

### One key per host, and why

Each host has its own entry, and the backend chooses the entry from the URL it is about to call, not from anything the interface tells it. So:

- You can keep an Anthropic key and an OpenRouter key at the same time and switch presets freely; each request carries the key for its own host.
- A key is never sent to a host it was not saved for. If you point Settings at a new host, requests go without a key until you save one for that host.
- A local server never sees your hosted keys. Requests to a host with no key don't touch the keychain at all, so the keychain is never asked about `localhost`.

### macOS: the "wants to use your confidential information" prompt

macOS ties a keychain item to the app that created it. quikleaf's release builds are not signed with an Apple Developer ID, so macOS may treat a new version as a different app and ask once, after an update, whether quikleaf may read its item. Choose **Always Allow** to stop the prompt for that version. If you choose **Deny**, the chat reports a keychain error; open Settings and save the key again.

## The `.env` file and `QUIKLEAF_API_KEY` (opt-in)

Choose **Settings → LLM provider → Key storage → Environment or .env file** if:

- the machine has no keychain (a Linux box without a Secret Service, a minimal window manager, a container), or
- you already manage keys in `.env` files or a secrets manager that exports variables, and want quikleaf to use the same thing.

In this mode quikleaf looks, in order, for:

1. **`QUIKLEAF_API_KEY` in its environment.** For example, start it from a shell with `QUIKLEAF_API_KEY=sk-... quikleaf notes.md`, or export it in your shell profile. The detached copy started by `quikleaf notes.md` inherits the variable. An app started from Finder, the Dock or the Start menu does not see your shell's variables.
2. **A `QUIKLEAF_API_KEY=` line in the `.env` file**: the one named in Settings, or the default above.

Only `QUIKLEAF_API_KEY` is read. Provider variables such as `ANTHROPIC_API_KEY` or `OPENAI_API_KEY` are ignored on purpose: quikleaf sends this key to whichever host you configured, and silently picking up `OPENAI_API_KEY` would send your OpenAI key to OpenRouter or anywhere else you point it.

### File format

One assignment per line, the usual `.env` rules:

```sh
# quikleaf
QUIKLEAF_API_KEY="sk-ant-..."
```

- `export QUIKLEAF_API_KEY=...` works too.
- Values may be bare, `"double-quoted"` or `'single-quoted'`. In a bare value, ` #` starts a comment.
- Blank lines and `#` comment lines are ignored; other variables are left alone.
- If the name appears more than once, the last one wins, as in a shell.

When you type a key in Settings in this mode, quikleaf rewrites the file with the `QUIKLEAF_API_KEY` line replaced (or appended), keeps every other line, creates the folder if needed, and sets the file to mode `0600`. **Remove Key** deletes the `QUIKLEAF_API_KEY` line and keeps the rest.

### Warnings

- **A `.env` file is plain text.** Anyone or anything that can read files as you can read the key: backups, sync clients, other programs, an agent with file access. Prefer the keychain where you can.
- **Do not put the file inside a project folder** that is shared or under version control. If you do, add it to `.gitignore`. The default location in the app's config folder is outside every project.
- **The key goes to the configured host.** Unlike the keychain, one environment key is not tied to a host. If you switch from OpenRouter to another hosted service, change the key too.

## How a request gets its key

```
Settings (webview)                     Rust backend (src-tauri/src/commands)
─────────────────                      ──────────────────────────────────────
Save with a key typed  ── api_key_set(host, key) ──▶ keychain: llm-api-key:<origin(host)>
                       ── api_key_write_env(file, key) ─▶ QUIKLEAF_API_KEY= in the .env file (0600)
(the field is cleared; the key is not kept in the webview)

Chat request           ── llm_chat_stream({ url, body, provider,
                                            auth: { source, envFile } }) ──▶
                                              keys::resolve_key(auth, url)
                                                none     → no key
                                                keychain → entry for origin(url)
                                                env      → $QUIKLEAF_API_KEY, else the .env file
                                              auth_headers(provider, key)
                                                anthropic → x-api-key + anthropic-version
                                                other     → Authorization: Bearer
                                              ──▶ HTTPS to the host
```

- `auth.source` is `keychain` only when `keyHosts` lists the request's origin, and `env` when env storage is chosen. Otherwise it is `none`, and auto-detect probes of local servers always use `none`.
- The request never carries the key itself. The backend rejects any `auth.source` other than `none`, `keychain` and `env`.
- Keychain reads run on a blocking thread (Secret Service talks D-Bus), so a slow or locked keyring does not stall the app.
- Errors come back as messages, such as "the Secret Service keyring is not available", "Cannot read /path/.env", or the OS's own keychain error. They are shown under the key field in Settings, or as the chat's error.

## Moving from 1.2.8 and earlier

Up to 1.2.8 the key was saved with the other settings in localStorage, in plain text (CodeQL flagged this as `js/clear-text-storage-of-sensitive-data`). The first time 1.2.9 starts:

1. If the old settings hold a key, quikleaf stores it in the keychain under the saved host's origin and rewrites the settings without it. A toast says *API key moved to the keychain*.
2. If the keychain is not available, quikleaf writes the key to the default `.env` file (mode `0600`), switches Key storage to *Environment or .env file*, and shows a warning naming the file. The key is no less protected than before (it was a plain-text file then too, in the webview's storage), and you can move it into a keychain later.
3. If neither works (a read-only disk, say), the key stays where it was, the chat keeps working as before, and a toast says what failed. quikleaf tries again at the next start.

From 1.2.9 on, saving settings never writes a key to localStorage, whatever is in the form.

Going back to 1.2.8 after the move: 1.2.8 does not read the keychain, so enter the key in its Settings again.

## Settings, step by step

**Settings → LLM provider:**

- **Key storage**: *OS keychain (recommended)* or *Environment or .env file (QUIKLEAF_API_KEY)*.
- **.env file** (only for the second choice): blank for the default, whose path is shown as the placeholder; `~/` is expanded.
- **API Key**: a password field, empty every time the dialog opens. Type a key and press **Save** to store it, replacing any key already stored for this host (keychain) or in the file (`.env`). Leave the field blank to keep the stored key. The key is never shown again; to change it, type the new one.
- **Remove Key**: deletes the keychain entry for the host in the form, or the `QUIKLEAF_API_KEY` line in the `.env` file.
- The line under the field says what is stored, for example *Key stored in the macOS Keychain for https://api.anthropic.com.*, *No key stored for https://openrouter.ai.*, *QUIKLEAF_API_KEY found in environment variable QUIKLEAF_API_KEY.*, or an error. It asks the store each time; it never shows the key.

If storing fails (you dismissed a keychain prompt, the keyring is locked), the dialog stays open with your key still in the field and nothing saved, so you can retry or switch to a `.env` file.

## Inspecting and removing keys with the OS tools

Everything quikleaf stores can be seen and deleted without quikleaf.

**macOS** (Keychain Access, or Terminal):

```sh
# list quikleaf's items
security find-generic-password -s com.deftio.quikleaf
# show one (macOS asks for your login password before revealing it)
security find-generic-password -s com.deftio.quikleaf -a "llm-api-key:https://api.anthropic.com" -w
# delete one
security delete-generic-password -s com.deftio.quikleaf -a "llm-api-key:https://api.anthropic.com"
```

In Keychain Access, search for `com.deftio.quikleaf`; the account column holds `llm-api-key:<origin>`.

**Windows** (Control Panel → Credential Manager → Windows Credentials, or a terminal): the target name is `<account>.<service>`.

```bat
cmdkey /list | findstr llm-api-key
cmdkey /delete:"llm-api-key:https://api.anthropic.com.com.deftio.quikleaf"
```

**Linux** (Seahorse "Passwords and Keys", KWallet Manager, KeePassXC, or `secret-tool` from libsecret-tools). Items carry the attributes `service=com.deftio.quikleaf` and `username=llm-api-key:<origin>`:

```sh
secret-tool search --all service com.deftio.quikleaf
secret-tool clear service com.deftio.quikleaf username "llm-api-key:https://api.anthropic.com"
```

**`.env`**: open the file in an editor. Settings shows its path.

## Threat model: what this protects against and what it does not

Protects against:

- **Reading the key from quikleaf's files.** Once the key has been moved (above), the webview's storage, the project file (`quikleaf.prj`) and the performance log hold no key. The keychain encrypts at rest; another user account on the machine cannot read it.
- **Sending a key to the wrong place.** The keychain key for a host is only attached to requests to that origin, chosen by the backend from the URL itself.
- **The interface leaking the key.** No stored key exists in the webview's memory or storage for page content, an extension or a bug to read. The interface can ask whether a key is stored, and nothing more.
- **Agents in the chat.** No chat tool reads Settings or the keychain, and the key is never in a prompt or the project file. The project chat's file tools can read files inside the project folder, which is one more reason to keep a `.env` file outside it (the default is).

Does not protect against:

- **Malware running as you.** A program running under your account while your keychain is unlocked can usually ask the keychain for items, subject to the OS's own prompts. A `.env` file offers no protection against it at all.
- **A host you chose.** The key goes to the host it belongs to; if that host or the network path to it is compromised, so is the key. quikleaf allows plain `http://` for local servers; do not save a key for a remote `http://` host.
- **Shoulder-surfing while typing**, screenshots of the field before Save, or clipboard managers that record a pasted key.

Rotate a key at the provider if you think it leaked; then type the new one in Settings.

## Troubleshooting

| You see | Meaning and fix |
|---|---|
| *The Secret Service keyring is not available on this system* | No keyring daemon on D-Bus. Install and start one (GNOME Keyring, KeePassXC with Secret Service enabled, KWallet), or switch Key storage to *Environment or .env file*. |
| *No key stored for https://…* after switching presets | Expected: keys are per host. Type the key for this host and Save. |
| A keychain prompt after every update (macOS) | The builds are not Developer ID-signed; choose *Always Allow* once per version. |
| 401 / "invalid x-api-key" from the provider | The stored key is wrong or revoked. Type the new key and Save; it replaces the old one. |
| *No QUIKLEAF_API_KEY in the environment or …/.env* | The file has no `QUIKLEAF_API_KEY=` line (check the spelling), or quikleaf is reading another file than you think: the path in the message is the one it read. |
| The environment variable is ignored | Key storage is set to the keychain (the variable is read only in *Environment or .env file* mode), or quikleaf was started from Finder, the Dock or the Start menu, which do not see shell variables. |
| *Could not move the API key* at startup | Neither the keychain nor the `.env` file could take the old key. It stays in the old settings and is used as before; quikleaf tries again at the next start. |

## For developers

- Backend: `src-tauri/src/commands/keys.rs`: `KeyAuth { source: none | keychain | env, envFile }`, `origin_of`, `resolve_key`, the `.env` parser and writer, and the commands `api_key_set`, `api_key_delete`, `api_key_status`, `api_key_write_env`, `api_key_clear_env`. The keychain sits behind the `SecretStore` trait; unit tests use an in-memory store. One ignored test (`cargo test os_keychain -- --ignored`) round-trips the real OS keychain with a throwaway entry.
- `src-tauri/src/commands/llm.rs`: `llm_chat`, `llm_chat_stream` and `llm_list_models` take `auth` instead of a key and call `keys::resolve_for_request`; `auth_headers` builds the provider's headers.
- Frontend: `src/settings/keys.ts` (`keyAuthFor`, `storeKey`, `removeKey`, `keyStatus`, `migrateLegacyKey`); `src/settings/settings.ts` (`saveSettings` drops `apiKey`; `migrateStoredKey` runs from `initSettingsUI`). `src/chat/providers.ts` sends `auth: keyAuthFor(settings)`.
- E2E: `e2e/mocks/tauri-core.ts` keeps an in-memory keychain (`__E2E__.keychain`, `keychainError`) and `.env` files (`__E2E__.envFiles`); `e2e/key-storage.spec.ts` checks that no key reaches localStorage or a request.
- Never add a code path that sends a stored key to the webview, or a request field that carries one. A new provider that needs a different header goes in `auth_headers`.
