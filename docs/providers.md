# Optional handoff drafting

Open **Model Settings** in the workspace header before starting a review. Choose a provider, then use **View models** to open its catalog and copy an ID available to your account. For Ollama, use an installed model. Choose limits and select **Save settings**. This stores defaults in this browser without contacting the provider or checking model access. Use **Clear settings** to remove them.

In an audit, choose **Handoff → Draft handoff** to edit the outgoing text. Reviewers can remove sensitive excerpts or write a summary from scratch. This is the only model action. File decisions, discussions and accounting checks work independently.

| Provider | Request destination | Model field |
|---|---|---|
| OpenAI | api.openai.com | Responses-compatible model ID |
| Anthropic | api.anthropic.com | Messages-compatible model ID |
| Gemini | generativelanguage.googleapis.com | Model ID without a path |
| OpenRouter | openrouter.ai | Publisher and model separated by a slash |
| Ollama | 127.0.0.1 on port 11434 | Installed model name with optional tag |

Hosted services use a key for one request. OpenRouter forwards the prompt to a model provider. Charges and data handling depend on the service. Ollama accepts no key in SRP. It requires an existing service on the user's device, browser permission and origin support. Confirm where that service performs inference before sharing confidential text. If a provider denies browser access, use manual handoff.

Inside Draft handoff, **Limits and preferences → Save preferences** updates the same defaults. **Forget preferences** clears them. A one-time override stays in the draft unless you save it. The byte limit applies to editable input text. The output setting requests a token limit from the provider. Usage is shown only if the response supplies token counts. These controls do not guarantee a monetary cap. Set any spending limits with the provider. Check the draft against the underlying decisions before sharing.

Provider behavior was tested with mocked HTTP responses. Check browser and account compatibility before relying on hosted or local model access. See [OpenRouter](https://openrouter.ai/docs/api-reference/overview) and [Ollama](https://docs.ollama.com/api/chat).
