# CodexHost Plugins

Two independent CodexHost plugins for model routing, provider management and model-fingerprint protection. They target CodexHost Web and Desktop and can be installed separately.

## Plugins

### Agent Models & Relays

`codex-api-providers` is the configuration layer.

- Choose models independently for each Agent
- Configure Codex and DeepSeek Harness routes
- Support multiple relays, protocols and same-ID routes
- Revoke removed models and restore earlier selections
- Check local relay memory and in-flight byte reservations
- Keep provider credentials in the provider plugin

Current package version `0.0.6`.

### Model Fingerprint Guard

`codex-model-guard` is the detection and protection layer.

- Run offline and scheduled fingerprint checks
- Compare current and archived results
- Review batch rule changes and return to edit on desktop or mobile
- Optionally protect eligible Codex work sessions
- Link to provider metadata without copying provider keys

Current package version `0.0.11`.

The two plugins share a read-only provider-data contract. They remain separate so each can be installed, upgraded and removed independently.

## Download and install

Download the two ZIP files from the [Releases](https://github.com/ShuiLiZe/codexhost-plugins/releases) page.

- [codex-api-providers-0.0.6.zip](https://github.com/ShuiLiZe/codexhost-plugins/releases/download/codex-api-providers-v0.0.6/codex-api-providers-0.0.6.zip) · [Setup and screenshots](codex-api-providers/README.md)
- [codex-model-guard-0.0.11.zip](https://github.com/ShuiLiZe/codexhost-plugins/releases/download/codex-model-guard-v0.0.11/codex-model-guard-0.0.11.zip) · [Setup and screenshots](codex-model-guard/README.md)

Before updating, let active relay requests and fingerprint checks finish. Back up the local plugin data and Codex configuration. Verify the ZIP against the SHA256SUMS file attached to its release. Use the installed plugin's update action where available.

In CodexHost Web, open the Plugins workspace and choose Import Plugin. In Desktop, open Settings, Plugins and choose Import Plugin. Import each ZIP separately. The `*-source.zip` files are development archives and are not needed for installation.

The packages target CodexHost `0.71.0`. Node.js `22` is used for the development and test workflow. Existing sessions and provider settings should be backed up before a major upgrade.

## Project scope

This project focuses on the combination of Agent-level model selection, Codex and DSH relay management, Web and Desktop support, scheduled fingerprint checks, history and optional work protection. Other model-routing and fingerprint projects exist, so this repository does not claim to be the first or only implementation.

## Development

Run the offline tests from the repository root.

```powershell
node --test dev/test.mjs dev/providers-test.mjs dev/providers-adapters-test.mjs dev/providers-catalog-test.mjs dev/providers-recover-test.mjs dev/providers-visibility-test.mjs dev/providers-protocols-test.mjs dev/providers-multi-test.mjs dev/providers-multi-http-test.mjs dev/providers-dsh-test.mjs dev/providers-access-test.mjs dev/providers-relay-test.mjs
node dev/providers-relay-memory.mjs
node --test dev/guard-test.mjs dev/guard-v05-test.mjs dev/guard-v06-test.mjs dev/guard-v07-test.mjs dev/guard-v08-test.mjs dev/guard-v09-test.mjs dev/guard-v10-test.mjs dev/native-test.mjs
node dev/guard-verify-policy.mjs
python dev/build.py
python dev/guard-build.py
```

Do not place real API keys, login files, local Host data or runtime data in this repository. The test suite uses synthetic fixtures.

## Third-party data and licenses

Bundled third-party code and reference data keep their license files under each plugin's `backend/vendor` directory. The fingerprint reference data and evaluation material are based on the Dubias project. Model icon geometry includes LobeHub-derived assets. Review those notices before redistributing modified packages.
