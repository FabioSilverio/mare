# Maré Sync Server

Serviço minúsculo que guarda a **posição de leitura** da timeline do Maré, para os dispositivos do mesmo usuário do Bluesky ficarem em sincronia. Sem senhas: a autenticação usa JWTs de *inter-service auth* do AT Protocol (o app pede `com.atproto.server.getServiceAuth` ao PDS do usuário e o servidor valida a assinatura contra a chave do DID).

## Endpoints

- `GET /api/position` → `{ position }` (lxm `app.mare.sync.getPosition`)
- `PUT /api/position` → grava se `updatedAt` for mais novo (lxm `app.mare.sync.putPosition`)
- `DELETE /api/position` → apaga os dados do usuário (lxm `app.mare.sync.deletePosition`)
- `GET /api/health` → `{ ok: true, did }`
- `GET /.well-known/did.json` → documento `did:web:<host>`

## Deploy

1. `npm install`
2. `vercel deploy` (ou `vercel deploy --prod`)
3. No painel da Vercel, adicione **Upstash Redis** pelo Marketplace (Storage → Marketplace). As variáveis de ambiente são injetadas automaticamente (`KV_REST_API_URL` / `KV_REST_API_TOKEN`; `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` também funcionam).
4. Opcional: defina `SERVICE_HOST` (ex.: `sync.meudominio.com`) se quiser fixar o host do DID de serviço. Sem isso, é usado o header `Host` da requisição.
5. Cole a URL do serviço (`https://seu-projeto.vercel.app`) em **Configurações** do app Maré.

Sem Redis configurado, o servidor usa memória local (só para desenvolvimento; um aviso é logado).

## Testes

```
npm test
```
