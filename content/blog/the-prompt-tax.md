# The Prompt Tax

### Why your AI coding harness costs more than the model

I gave pi and opencode the same one-word task on the same local model. One sent up to **5.2× more input tokens** before it answered.

I run a 24 GB quant of Qwen4-35B-A3B on a 16 GB M1 Mac mini. It is a sparse mixture-of-experts: 35B parameters total, but only 3B active per token. The Cloudroom repo on Hugging Face lists this 2-bit build for 16 GB Macs. The active core is 11.7 GiB; the other 10.73 GiB is an embedding table that can stay mapped on the SSD. At my 65,536-token context, Ollama still put 10 of 41 layers on CPU. That is a serving trade-off, not the model failing to fit.

The interesting part is not that the model runs. It is what the agent in front of it costs.

## The test

I put a logging proxy between Ollama and two coding harnesses:

- **pi 1.10.0** — a small terminal agent
- **opencode 2.5.1** — the bigger one with tools, services and title generation

Both got the same prompt: `Reply with exactly: pong`. Empty directory. Cold model between runs. One user message. I logged every request body, every token, every second, and the swap macOS wrote to disk.

I ran opencode twice with isolated configs and once against my real daily service, so the comparison includes both a clean baseline and the configuration I actually use.

The machine was a 2020 M1 Mac mini with 16 GB unified memory. I used Ollama 0.40.22 and the `cloudroom:2bit` Qwen4-35B-A3B GGUF. With my 65,536-token context, Ollama loaded 31 of 41 layers on GPU and 10 on CPU; prefill was about 94 tokens/second. The model's repo targets 16 GB Macs with an 8K context and 8-bit KV cache, so my larger context is a serving configuration choice.

| Run | Request | Tools | Input tokens | First token | Wall time | Swap | Harness RAM |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| pi | 6.7 KB | 4 | 1,695 | 28 s | 30 s | 3.0 GB | 133 MB |
| opencode minimal | 21.5 KB | 12 | 5,611 (5,134 + 477 title) | 74 s | 76 s | 6.5 GB | 440 MB |
| opencode daily, isolated | 23.8 KB | 13 | 6,234 (5,757 + 477 title) | 87 s | 143 s* | 8.3 GB | ~1.2 GB† |
| opencode daily, live | 35.0 KB | 13 | 8,766 (8,289 + 477 title) | 118 s | 121 s | 11.1 GB | ~525 MB idle |

*Includes about 55 seconds of first-run plugin fetching over the network. †Includes the pre-existing daily opencode service, so this is an upper bound. Swap is decimal GB; chart labels use GiB. Harness RAM for pi and opencode minimal is a 4B-model process-tree peak.

## The number that matters

For a four-letter answer:

- **pi:** 1,695 input tokens
- **opencode:** 5,611–8,766 input tokens, including its 477-token title call

That is **3.3–5.2× more input tokens**, or **231–417% more**.

The model prefills at roughly 94 tokens per second on this machine, so every extra 1,000 tokens costs about 10.6 seconds before the first token appears. opencode is not paying a 10% overhead. It is asking the model to read a manual before it answers.

<img src="/assets/prompt-tax-prompt-payload.png" alt="What each harness sends before it says hello">

<img src="/assets/prompt-tax-prefill-linear.png" alt="The model charges by the token; the harness chooses how many">

## The title tax

opencode also asks the model to name the chat. That is a separate **477-token request** at the start. One runner, one slot: the title goes first, the answer waits. Cost: **13–18 seconds**. pi does not do this.

On a large GPU with parallel slots, that cost can hide. On a single-user, single-slot setup, it is right in front of you.

<img src="/assets/prompt-tax-time-breakdown.png" alt="Where half a minute to two minutes go">

## The memory bill

Swap per `pong`:

- **pi:** 3.0 GB
- **opencode minimal:** 6.5 GB
- **opencode daily, isolated:** 8.3 GB
- **opencode daily, live:** 11.1 GB

Wired memory sat at 12.6–12.8 GB. Free RAM dropped to 14–55 MB. The runner peaked at 11.8–12.7 GB in every run, so this is not a leak. The heavier harness simply keeps the machine at saturation longer.

<img src="/assets/prompt-tax-swap-cost.png" alt="One pong drags gigabytes through the SSD">

## The harness itself

Measured on a small 4B model, so the model's own memory does not blur the harness footprint:

- **pi:** 133 MB, one process.
- **opencode minimal:** 440 MB, two processes (343 MB server + 96 MB client).
- **opencode daily idle stack:** about 525 MB, four processes. All opencode processes peaked at about 1.2 GB during the isolated daily run (including the pre-existing service).

<img src="/assets/prompt-tax-harness-footprint.png" alt="The harness itself is a tenant too">

## What it costs

Both harnesses use the same model at the same price per token. The only difference is consumption, so the cost multiplier is the token multiplier.

At QwenCloud’s list price for `qwen4-35b-a3b` at the time of writing — **$0.06 per 1M input tokens** — that works out to roughly:

| Per question | pi | opencode | opencode vs pi |
| --- | ---: | ---: | --- |
| Prompt tokens | 1,695 | 5,611–8,766 | **3.3–5.2× more** (+231–417%) |
| API input cost | $0.00010 | $0.00034–$0.00053 | **3.3–5.2× more** |
| Per 1,000 questions | $0.10 | $0.34–$0.53 | **+$0.23–$0.42** |
| Wait for the answer | 30 s | 76–121 s | **46–91 s slower** |
| Swap written | 3.0 GB | 6.5–11.1 GB | **3.5–8.1 GB more** |

The absolute numbers are small because this model is cheap. The **3.3–5.2× multiplier is not**. Apply it to whatever you actually pay per token, and the gap scales with your volume.

On a local machine, you pay in a different currency: **46–91 extra seconds per question** and **3.5–8.1 GB more swap**. Over 1,000 questions, that is 12.8–25.3 hours of extra waiting and 3.5–8.1 TB written to the SSD.

## What this means

- If you pay per token, harness overhead is a direct multiplier on your bill.
- If you run locally, you pay in latency and disk writes.
- Features are not free. Tool schemas, system prompts and background calls all show up in the prompt.
- pi is cheaper for this task. opencode brings tools, subagents, MCP and title generation. Those may be worth the cost. The point is to choose deliberately, not accidentally.

## The caveat

This is one model, one machine, one task and specific harness versions. It is not a universal benchmark. The isolated daily opencode run also included about 55 seconds of first-run plugin fetching. But a one-word answer is close to the floor of what a harness sends. Longer conversations and bigger tool sets do not make the fixed prompt disappear.

## The takeaway

Your model is not the only thing you are paying for. The harness decides how many tokens the model reads before it does any work.

Count the payload. Proxy the API. Compare tokens before the first token returns.
