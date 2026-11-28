# Oracle Agent Spec: sources (read 2026-11-28)

- https://oracle.github.io/agent-spec/ redirects to the 26.3.1 docs (pyagentspec 26.3.1 on PyPI), whose language specification is still `language_spec_25_4_1.html`: the newest `agentspec_version` is `"25.4.1"` (format YEAR.QUARTER.PATCH; the generated JSON schema's `AgentSpecVersionEnum` is `["25.4.1"]`).
- `Agent`: required `name`, `llm_config`, `system_prompt`; also `id`, `description`, `metadata`, `inputs`, `outputs`, `tools`, `$referenced_components`, `component_type`; no other keys.
- `OpenAiCompatibleConfig`: required `name`, `url`, `model_id`; also `id`, `description`, `metadata`, `default_generation_parameters`.
- `MCPTool`: required `name`, `client_transport`; also `id`, `description`, `metadata`, `inputs`, `outputs`. Inputs are JSON Schema objects with a `title`.
- `StreamableHTTPTransport`: required `name`, `url`; also `id`, `description`, `metadata`, `session_parameters`, `headers` (string map).
- A component may be replaced by `{"$component_ref": "<id>"}` when `$referenced_components` holds it, so the one transport is shared by every tool.
- The model endpoint stays a placeholder (`<LLM_URL>`, `<MODEL_ID>`): the agent runs on the importer's own model and reaches Delegate through MCP.
