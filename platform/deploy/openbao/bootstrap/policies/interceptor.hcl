# AppRole "interceptor": the Interceptor Service (#122, design/ADR-C08 D1). Only its own secrets: the
# password of the database role platform_app, and the key LiteLLM shows it.
path "kv/data/interceptor/*" {
  capabilities = ["read"]
}
