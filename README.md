# SUNNER ☀️

Plataforma social na web: conversas por texto, salas, voz (WebRTC), amigos, atividades e um espaço de trabalho com janelas arrastáveis e totalmente personalizável. A identidade visual vem do logo oficial (`public/logo.png`, usado também como favicon, ícone e tela de abertura).

## Stack

| Camada | Tecnologia |
| --- | --- |
| Front-end | Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS 4 · fontes Inter/Sora/JetBrains Mono (`@fontsource-variable`) |
| Back-end | Route handlers do Next.js (`src/server`), roteador próprio, validação no servidor |
| Banco | PostgreSQL via Drizzle ORM (`src/db/schema.ts`) |
| Tempo real | Server-Sent Events (`/api/stream`) + hub em memória; sinalização WebRTC pelo mesmo canal |
| Voz / tela | WebRTC (malha P2P) com *perfect negotiation*, STUN/TURN configuráveis |
| Local | `localStorage` (preferências, temas, chave), IndexedDB (rascunhos, layouts) |

### Organização

```
src/
  app/                 layout, página única, rotas /api (catch-all + stream + health)
  db/                  schema Drizzle, DDL de bootstrap (gerado), conexão
  server/              core (sessão, hub SSE, rate limit, roteador), services, routes/*
  lib/                 estado global, tempo real, voz (WebRTC), temas/prefs, sons, API client
  components/
    shell/             gerenciador de janelas, desktop, dock, busca global, notificações
    apps/              Home, Conversas, Amigos, Salas, Sala, Perfil, Configurações, Theme Studio,
                       Soundboard, Atividades, Eventos, Playlist
```

## Configuração

1. Requisitos: Node 20+ e PostgreSQL 14+.
2. `cp .env.example .env` e ajuste `DATABASE_URL`.
3. `npm install`
4. Criar tabelas (duas opções):
   - `npx drizzle-kit push --config drizzle.config.json` (recomendado), ou
   - não fazer nada: no primeiro acesso o servidor cria as tabelas sozinho se o banco estiver vazio (`src/db/ddl.ts`, gerado por `scripts/gen-ddl.sh` — rode-o sempre que alterar `schema.ts`).
5. Desenvolvimento: `npm run dev` → http://localhost:3000
6. Produção: `npm run build && npm run start`

### Variáveis de ambiente

| Variável | Obrigatória | Para quê |
| --- | --- | --- |
| `DATABASE_URL` | sim | conexão PostgreSQL |
| `STUN_URLS` | não | lista separada por vírgula (padrão: STUN do Google e da Cloudflare) |
| `TURN_URLS` | recomendado em produção | ex.: `turn:turn.seudominio.com:3478,turns:turn.seudominio.com:5349` |
| `TURN_SECRET` | com TURN (coturn) | segredo `static-auth-secret` do coturn → o servidor gera credenciais temporárias por usuário |
| `TURN_USERNAME` / `TURN_CREDENTIAL` | alternativa ao segredo | credenciais fixas de um TURN |
| `GIPHY_API_KEY` ou `TENOR_API_KEY` | opcional | habilita a busca de GIFs (sem chave é possível colar o link direto de um GIF) |

Nenhuma chave é enviada ao navegador: GIFs e TURN passam pelo servidor.

## Publicar na web

- Qualquer host Node com PostgreSQL (Railway, Render, Fly.io, VPS…). Use HTTPS (cookies `Secure` são ativados automaticamente com `x-forwarded-proto: https`, e `getUserMedia`/`getDisplayMedia` exigem HTTPS).
- **Rode uma única instância do servidor** (ver limitações) e garanta que o proxy não faça *buffering* de `text/event-stream` (o SUNNER já envia `X-Accel-Buffering: no`).
- Para voz fora de redes simples (NAT simétrico, redes corporativas, 4G), instale um **coturn** e configure `TURN_URLS` + `TURN_SECRET`.

## O que foi implementado

- **Identidade anônima**: sem cadastro. Chave secreta guardada só como hash no servidor; cookie HttpOnly + cópia local opcional; exportar/importar backup, gerar nova chave, esquecer ou excluir identidade.
- **Perfil**: nome, @usuário, foto, banner, bio, status, cor, disponibilidade (com ausência automática após 5 min), decorações e conquistas.
- **Amigos**: solicitações, aceitar/rejeitar, remover, bloquear, favoritos, presença, atividade compartilhada (“Em voz · Sala X”) com privacidade, silenciar usuário, convites, notificações, ligar (cria uma sala de voz temporária privada e convida).
- **Conversas**: privadas, grupos e salas; editar/apagar, respostas, threads, menções, reações, emojis, figurinhas, GIFs, imagens/vídeos/áudio/arquivos com progresso e erros, pré-visualização de links, fixar, favoritar, encaminhar, digitando, não lidas, rascunhos (IndexedDB), busca por texto/usuário/data, silenciar, negrito/itálico/código/blocos/spoilers/citações.
- **Salas**: social/texto/voz, pública/privada, temporária/persistente, limite, link de convite (regenerável), bloquear entradas, remover/banir, silenciar (texto e voz), moderadores, transferir propriedade, aparência (cor/imagem).
- **Voz**: WebRTC real entre navegadores, microfone, escolha de entrada/saída, teste de microfone, volume individual e geral, detecção de voz, push-to-talk, sensibilidade, eco/ruído/AGC, indicador de fala, reconexão (ICE restart + re-entrada após queda do SSE), atalhos.
- **Transmissão de tela** (`getDisplayMedia`): tela/janela/aba, áudio quando o navegador oferece, visualização, tela cheia, volume, parar, indicador.
- **Atividades** (tudo sincronizado em tempo real pelo servidor): enquetes, quiz, perguntas e respostas, adivinhação (segredo só no servidor), desafios, sorteios, dados/moeda/roleta/equipes (aleatoriedade criptográfica), eventos com RSVP e calendário, contagem regressiva, playlist/fila de mídia compartilhada (YouTube e arquivos), reações em tempo real, soundboard com 16 sons sintetizados + sons próprios.
- **Interface**: janelas arrastáveis/redimensionáveis/minimizáveis/maximizáveis/reabríveis, encaixe nas bordas, layouts predefinidos e salváveis, dock configurável, menu principal, central de notificações, busca global (Ctrl+K), atalhos personalizáveis, versão mobile com navegação por abas.
- **Temas**: escuro/claro/AMOLED, cores, gradiente, bordas, arredondamento, transparência, sombras, fontes, tamanho de texto, ícones, animações, plano de fundo, densidade; **Theme Studio** com criar/editar/duplicar/renomear/excluir/exportar/importar/restaurar. Temas são *dados validados* — nunca CSS arbitrário.
- **Segurança**: validação e sanitização no servidor, renderização de mensagens sem HTML bruto (React escapa tudo), proteção CSRF (`Sec-Fetch-Site`/Origin), rate limiting e anti-spam, validação de arquivos por *magic bytes* + lista de bloqueio de executáveis + `nosniff`/CSP/`sandbox` na entrega, SVG/HTML nunca servidos inline, link preview com proteção SSRF (DNS + IPs privados + redirecionamentos), permissões de sala aplicadas no servidor, bloqueios, denúncias (tabela `reports`), cota de 200 MB por identidade.

## Limitações conhecidas (leia antes de publicar)

- **Voz/tela não foi testada com navegadores reais neste ambiente de desenvolvimento** (o sandbox não possui bibliotecas para executar um navegador). A lógica segue o padrão *perfect negotiation* e a sinalização/entrada/saída foi validada contra o servidor, mas valide com dois navegadores/dispositivos antes de divulgar.
- **Malha P2P**: cada participante envia áudio para todos os outros; o servidor limita a **10 pessoas por sala de voz**. Transmissão de tela multiplica o envio por espectador. Para salas grandes seria necessário um SFU (LiveKit, mediasoup, Janus) — não incluído.
- **TURN**: sem `TURN_*` configurado só há STUN; redes restritivas podem não conectar (a interface mostra “só STUN”).
- **Instância única**: o hub de tempo real, a presença, o estado de voz e o *rate limiting* ficam em memória do processo. Para escalar horizontalmente é preciso trocar o hub por Redis Pub/Sub (ponto único: `src/server/core.ts`).
- **Silenciar na voz** é aplicado pelo cliente (e impede mensagens no servidor); em uma malha P2P o servidor não consegue cortar o áudio de um cliente modificado.
- **Push-to-talk** só funciona com a aba do SUNNER em foco (limitação dos navegadores; não há atalhos globais).
- **Sem criptografia ponta a ponta**: mensagens e arquivos ficam legíveis no servidor/banco. Arquivos são guardados em `bytea` no PostgreSQL (limite de 10 MB cada) — para volume real, mova para S3/R2.
- **Identidade**: não há sincronização entre dispositivos; perder a chave = perder a conta. Temas/layouts/prefs são locais (vão no arquivo de backup).
- **Playlist**: vídeos do YouTube são embutidos e sincronizados no início da faixa; o fim da faixa não é detectável, então avança pelo botão “Próxima”. Arquivos de áudio/vídeo diretos avançam sozinhos.
- **Moderação**: denúncias são apenas gravadas (`reports`); não há painel administrativo.
- GIFs exigem chave de API (veja a tabela acima); sem chave, a interface avisa e aceita links diretos.
