<p align="center">
  <img src="public/icons/logo-512.png" alt="Monkey Grab Logo" width="128" height="128" />
</p>

<h1 align="center">Monkey Grab</h1>

<p align="center">
  Extensão para <strong>Firefox</strong> e <strong>Chrome / Chromium</strong> que monitora, notifica e resgata automaticamente jogos grátis, DLCs, playtests e chaves em <strong>7 plataformas</strong>.
</p>

---

## Plataformas suportadas

| Plataforma | O que o Monkey Grab faz |
| --- | --- |
| **Epic Games Store** | Jogos grátis semanais, promoções `-100%` na loja, DLCs gratuitos e ofertas mobile opcionais (Android e iOS UE). |
| **Steam** | Jogos base e DLCs com `-100%` (grátis para manter), filtro opcional de aprovação mínima e ativação automática de chaves Steam. |
| **GOG** | Giveaways da página inicial e ativação automática de códigos GOG em duas etapas. |
| **IndieGala** | Jogos DRM-Free em *Freebies*, giro diário da *Wheel of Fortune* e extração de chaves Steam ganhas na roleta. |
| **Prime Gaming (Luna)** | Resgate direto na conta Amazon/Luna e captura de códigos externos (GOG, Microsoft Store e Legacy Games). |
| **Alienware Arena** | Listagem de giveaways com exibição do custo real em pontos **ARP**, estoque de chaves, coleta diária/semanal de ARP e opção dedicada para permitir ou bloquear compra automática com pontos ARP. |
| **AMD Gaming** | Promoções e chaves Steam/externas com leitura de requisitos de atributos da conta (`INT`, `STR`, `DEX`, `CHR`) e sincronização de *My Loot*. |

---

## Capturas de tela

<p align="center">
  <img src="docs/readme/1-jogos.png" alt="Monkey Grab — Aba Jogos e Filtros" width="49%" />
  <img src="docs/readme/2-chaves.png" alt="Monkey Grab — Aba Chaves Salvas" width="49%" />
</p>
<p align="center">
  <img src="docs/readme/3-lojas.png" alt="Monkey Grab — Aba Lojas Conectadas" width="49%" />
  <img src="docs/readme/4-automacao.png" alt="Monkey Grab — Aba Automação e Filtros de Título" width="49%" />
</p>

---

## Principais recursos

- **Painel compacto e modo tela cheia**: abra pelo ícone da barra do navegador (`760×580`) ou expanda em aba completa com grade responsiva e ícones reais das 7 plataformas.
- **Multi-idioma automático (UI e lojas)**: detecta automaticamente o idioma do navegador entre **14 idiomas** (incluindo espelhamento RTL nativo para Árabe e tipografia CJK para Japonês, Coreano e Chinês, além de opção manual em **Preferências**) e reconhece botões, bloqueios e confirmações das lojas em qualquer idioma da conta.
- **Escolha e filtro por categoria de jogo**: filtre rapidamente na aba **Jogos** ou escolha em **Preferências** apenas os estilos que você quer resgatar (**Ação**, **Aventura**, **Tiro / FPS**, **RPG**, **Estratégia**, **Simulação**, **Corrida e Esporte**, **Terror** e **Puzzle e Casual**).
- **Filtros completos de ofertas**: filtre por loja, status (**Disponíveis**, **Na conta**, **Em breve**, **Ignorados**), tipo (**Jogos**, **DLCs**, **Playtests**), plataforma de ativação (**Steam**, **GOG**, **Epic**, **Amazon**, **Não-Steam** ou **Só 0 ARP / Grátis**), ordenação (**Disponíveis**, **Novos**, **Prazo**, **Nome A–Z**, **Loja**), botão **Ignorar** individual em cada oferta e lista de **palavras bloqueadas nos títulos**.
- **Controle de pontos ARP na página Jogos**: veja exatamente quantos pontos ARP cada oferta do Alienware custa (`0 ARP · Grátis`, `100 ARP`, `1.000 ARP`, `2.000 ARP`) e escolha direto na aba **Jogos** se quer compra automática e até qual limite de ARP gastar.
- **Notificações clicáveis**: clicar em qualquer notificação do sistema leva direto para a oferta encontrada, para a aba de verificação aberta ou para o cartão destacado na aba **Chaves**.
- **Aba de Chaves com proteção visual**: códigos ainda não ativados ficam mascarados na tela contra capturas acidentais (`XXXX-•••••-XXXX`, clique para revelar ou copiar) e só exibem ativação automática na Steam/GOG quando pertencem a essas lojas.
- **Backup local JSON**: exporte e restaure histórico, chaves salvas e preferências a qualquer momento na aba **Automação**.

---

## Instalação rápida (Releases)

Baixe os pacotes prontos na página de [**Releases**](https://github.com/TIOXMOGGER/monkey-grab/releases):

### Firefox
- **Uso em desenvolvimento / teste imediato**: abra `about:debugging#/runtime/this-firefox`, clique em **Carregar extensão temporária...** e selecione o arquivo `manifest.json` dentro de `dist/firefox` (ou o `.zip` da Release).
- **Uso permanente**: assine o `monkey-grab-firefox.zip` gratuitamente na sua conta do [Mozilla Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution) na opção *"Faça você mesmo"* (*On your own*) e instale o `.xpi` assinado no Firefox.

### Chrome / Edge / Brave
1. Baixe e extraia `monkey-grab-chrome.zip` (ou gere `dist/chrome` pelo comando de build abaixo).
2. Abra `chrome://extensions` e ative o **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione a pasta `dist/chrome`.

---

## Compilando a partir do código-fonte

Pré-requisito: **Node.js 20+**.

```bash
# 1. Instalar dependências
npm install

# 2. Verificar tipos e rodar testes unitários
npm run typecheck
npm test

# 3. Gerar pacotes para Chrome (dist/chrome) e Firefox (dist/firefox)
npm run build
```

---

## Estrutura do projeto

```text
├── public/
│   ├── _locales/       # Catálogos WebExtension em 14 idiomas
│   ├── icons/          # Logotipo da extensão e ícones vetoriais oficiais das 7 lojas
│   └── manifest.json   # Manifesto base MV3
├── src/
│   ├── background.ts   # Agendamento, varredura das 7 lojas e roteamento de notificações
│   ├── content/        # Scripts de resgate e leitura nas páginas oficiais das lojas
│   ├── popup/          # Interface do painel (popup compacto + aba expandida)
│   ├── shared/         # Tipos, armazenamento local, permissões e segurança de URLs/chaves
│   └── stores/         # Parsers e clientes das 7 plataformas suportadas
├── tests/              # Suíte de testes unitários (Vitest)
└── build.mjs           # Script de build (esbuild) para Chrome MV3 e Firefox MV3
```

---

## Licença

Distribuído sob a licença **GNU General Public License v3.0 (GPL-3.0)** — consulte o arquivo [LICENSE](LICENSE).
