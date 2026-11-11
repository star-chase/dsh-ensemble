# Planted-bug routing eval

Drives the dispatch-front agent with one-sentence prompts against two teams, using the cheapest official DeepSeek model (`deepseek-flash`). Workers run in throwaway copies of a small Python/pytest repo under `/workspace/dsh-eval/` (no Docker on this box).

## Run

Requires `DEEPSEEK_API_KEY` in the environment (never committed). Isolated `DSH_HOME` and port 3087 on 127.0.0.1; does not touch 3083.

```bash
./scripts/run-eval.sh
```

Writes `eval/results.json` and `eval/REPORT.md`. The harness auto-decides in-scope bash approvals over HTTP and stops if estimated spend exceeds about $2 (official flash peak prices).

The leak scanner looks for a leading `sk-` token (word boundary). Task ids of the form `task-<uuid>` are not matches. After a run, `REPORT.md` may include a post-run analysis if recording or isolation issues were found.

