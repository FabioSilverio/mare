# Maré

Cliente de **Bluesky e Mastodon para Windows**: as duas redes numa timeline só, com a posição de leitura sincronizada entre dispositivos.

## Baixar

Pegue o instalador mais recente em [Releases](https://github.com/FabioSilverio/mare/releases/latest) (`Mare-Setup-x.y.z.exe`). O app instalado se atualiza sozinho: quando sai uma versão nova aparece um botão na barra lateral (ou em Configurações → Sobre).

> O instalador não é assinado digitalmente, então o Windows mostra o aviso do SmartScreen: clique em **Mais informações → Executar assim mesmo**.

## O que tem

- Timeline unificada (Bluesky + Mastodon), contador de não lidos e posição mantida quando chegam posts novos
- Posição de leitura sincronizada (marcador do Mastodon + servidor opcional para o Bluesky, em `sync-server/`)
- Listas e feeds fixados na página inicial; o app reabre onde você parou
- Threads com respostas aninhadas, composer com crosspost, imagens, vídeo, GIF, texto alternativo e menções entre redes
- Notificações, busca, perfis, mensagens diretas, salvos
- Tema claro/escuro com Mica do Windows 11 e atalhos de teclado (`j`/`k`, `l`, `r`, `s`, `n`, `Ctrl+1…7`)

## Desenvolvimento

```bash
npm install
npm run dev        # app em modo desenvolvimento
npm run typecheck
npm run dist       # gera dist/Mare-Setup-*.exe
npm run release    # depois de subir a versão no package.json: publica no GitHub e os apps se atualizam
```

Feito com Electron, React, TypeScript, Motion e `@atproto/api`.
