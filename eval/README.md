# Planted-bug routing eval

Drives the dispatch-front agent with one-sentence prompts against two teams, using the cheapest official DeepSeek model (`deepseek-flash`). Workers run in throwaway copies of a small Python/pytest repo under `/workspace/dsh-eval/` (no Docker on this box).

## Run

Requires `DEEPSEEK_API_KEY` in the environment (never committed). Isolated `DSH_HOME` and port 3087 on 127.0.0.1; does not touch 3083.

```bash
./eval/run.sh
```

(`scripts/run-eval.sh` is the same entrypoint.) Writes `eval/results.json` and `eval/REPORT.md`. Token cost sums the dispatcher session and every worker session (`session_view`, with inspect fallback after an ephemeral session is archived). The harness auto-decides in-scope bash approvals over HTTP and stops if estimated spend exceeds about $2, priced at official `deepseek-flash` **peak** list rates (conservative for the cap). Off-peak (half price) is Beijing time weekdays 12:00–14:00 and 18:00–09:00, plus all weekends and Chinese public holidays; peak is weekdays 09:00–12:00 and 14:00–18:00, excluding holidays. Source: https://api-docs.deepseek.com/zh-cn/quick_start/pricing

The leak scanner looks for a leading `sk-` token (word boundary). Task ids of the form `task-<uuid>` are not matches. After a run, `REPORT.md` may include a post-run analysis if recording or isolation issues were found.

