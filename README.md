<p align="center">
  <img src="public/icons/logo-512.png" alt="Monkey Grab" width="112" height="112" />
</p>

<h1 align="center">Monkey Grab</h1>

<p align="center">
  Extensão de navegador para <strong>Chrome</strong>, <strong>Edge</strong>, <strong>Brave</strong> e <strong>Firefox</strong> que verifica ofertas grátis nas lojas de PC e resgata automaticamente os jogos nas contas em que você já está conectado.
</p>

<p align="center">
  <a href="https://github.com/TIOXMOGGER/monkey-grab/releases/latest"><strong>Baixar última versão</strong></a> ·
  <a href="#como-usar">Como usar</a> ·
  <a href="#privacidade">Privacidade</a> ·
  <a href="#donate">Donate</a>
</p>

---

## O que ela faz

- Verifica novas ofertas ao abrir o navegador, a cada 1, 6 ou 12 horas, ou uma vez por dia no horário escolhido.
- **Epic Games Store**: jogos grátis semanais, promoções com `-100%` na loja e jogos mobile grátis opcionais (Android e iOS na UE).
- **Steam**: jogos e conteúdos `-100%` grátis para manter na conta, com opção de nota mínima de aprovação e ativação automática de chaves Steam.
- **GOG**: giveaways da loja e ativação automática de códigos GOG.
- **IndieGala**: jogos gratuitos da seção *Freebies*, giro diário da *Wheel of Fortune* e resgate das chaves Steam ganhas na roleta.
- **Prime Gaming**: resgate direto na conta Amazon/Luna e captura de códigos para GOG, Epic, Microsoft Store e Legacy Games.
- **Alienware Arena**: giveaways com leitura de custo em pontos ARP, coleta diária de pontos e limite configurável para nunca gastar seus ARP sem permissão.
- **AMD Gaming**: captura de chaves e promoções ativas para a conta conectada.
- Permite filtrar por loja, status, tipo (jogo, DLC ou playtest), plataforma de ativação, ordem, palavras ignoradas e **categorias de jogo** (*Ação*, *Aventura*, *Tiro / FPS*, *RPG*, *Estratégia*, *Simulação*, *Corrida e Esporte*, *Terror* e *Puzzle e Casual*).
- Modo apenas radar: desligue o resgate automático se preferir só receber os avisos e escolher manualmente quais jogos pegar nos cartões.
- Cofre de chaves integrado para copiar ou ativar códigos que precisem de resgate manual.
- Disponível em 14 idiomas.

<p align="center">
  <img src="docs/readme/1-jogos.png" width="49%" alt="Ofertas ativas e filtros" />
  <img src="docs/readme/2-chaves.png" width="49%" alt="Cofre de chaves" />
</p>
<p align="center">
  <img src="docs/readme/3-lojas.png" width="49%" alt="Lojas conectadas" />
  <img src="docs/readme/4-automacao.png" width="49%" alt="Preferências e categorias" />
</p>

---

<a id="como-usar"></a>
## Como usar

1. Faça login nas lojas que você usa no mesmo navegador.
2. Baixe o pacote do seu navegador em [**Releases**](https://github.com/TIOXMOGGER/monkey-grab/releases/latest):
   - **Chrome / Edge / Brave / Opera**: extraia `monkey-grab-chrome.zip`, abra `chrome://extensions`, ative o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e selecione a pasta extraída.
   - **Firefox**: abra `about:debugging#/runtime/this-firefox`, clique em **Carregar extensão temporária...** e selecione `monkey-grab-firefox.zip` (ou assine gratuitamente na sua conta do [Mozilla Developer Hub](https://addons.mozilla.org/developers/addon/submit/distribution) na opção *On your own* para uso permanente).
3. Abra o ícone do **Monkey Grab** na barra do navegador e escolha quais lojas, categorias e horários deseja usar.

A extensão funciona enquanto o navegador estiver aberto.

---

<a id="privacidade"></a>
## O que ela acessa e o que não acessa

O resgate é feito usando a sessão das lojas em que você já entrou no navegador, clicando nos mesmos botões que você clicaria.

| Permissão | Para que serve |
| --- | --- |
| Lojas suportadas (Steam, Epic, GOG, IndieGala, Prime, Alienware e AMD) | Consultar os jogos gratuitos e concluir o resgate na loja |
| Abas e Scripts | Abrir a página oficial da oferta em segundo plano, clicar no resgate e fechar a aba |
| Alarmes | Verificar novas ofertas no intervalo configurado |
| Armazenamento local | Salvar suas preferências, jogos resgatados e chaves no próprio navegador |

- **Nunca vê suas senhas.**
- **Não acessa outros sites** fora das 7 lojas suportadas.
- **Não lê seu histórico de navegação.**
- **Sem servidor externo e sem rastreamento:** suas contas, preferências e chaves ficam guardadas somente no seu navegador.

---

<a id="donate"></a>
## Donate

O **Monkey Grab** é gratuito e de código aberto. Se a extensão já garantiu jogos grátis na sua conta e você quiser apoiar o projeto, qualquer doação ajuda a manter as atualizações em dia:

<p>
  <a href="https://github.com/sponsors/TIOXMOGGER">
    <img src="https://img.shields.io/badge/Sponsor-GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white" alt="GitHub Sponsors" />
  </a>
  &nbsp;
  <a href="https://buymeacoffee.com/tioxmogger">
    <img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee" />
  </a>
</p>

---

## Licença

Distribuído sob a licença [GPL-3.0](LICENSE).
