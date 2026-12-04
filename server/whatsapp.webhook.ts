import express, { Request, Response } from "express";
import { whatsappService } from "./whatsapp.service";
import { isValidTwilioSignature } from "./twilioSignature";

// Webhook para receber mensagens da Twilio/WhatsApp
export const whatsappWebhook = express.Router();

// Função auxiliar para enviar mensagem via Twilio
async function sendWhatsAppMessage(to: string, body: string): Promise<void> {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  const from = process.env.WHATSAPP_PHONE_NUMBER;

  if (!accountSid || !authToken || !from) {
    console.error("[WhatsApp] Credenciais do Twilio não configuradas");
    return;
  }

  try {
    // Fazer requisição direta à API do Twilio (sem SDK)
    const url = `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`;
    const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        From: `whatsapp:${from}`,
        To: `whatsapp:+${to}`,
        Body: body,
      }).toString(),
    });

    if (!response.ok) {
      const error = await response.text();
      console.error("[WhatsApp] Erro ao enviar:", error);
    } else {
      console.log(`[WhatsApp] Mensagem enviada para +${to}`);
    }
  } catch (error) {
    console.error("[WhatsApp] Erro na requisição:", error);
  }
}

// Rota para Twilio Webhook (POST)
// Só aceita mensagem que veio de verdade do Twilio (assinatura com o Auth
// Token). Sem isso, qualquer pessoa fazia o WhatsApp da ONG mandar mensagem
// pra qualquer número, gastando o saldo da conta.
function webhookUrlCandidates(req: Request): string[] {
  const urls = new Set<string>();
  const publicAppUrl = process.env.PUBLIC_APP_URL?.trim();
  if (publicAppUrl) {
    try {
      urls.add(`${new URL(publicAppUrl).origin}${req.originalUrl}`);
    } catch {
      // PUBLIC_APP_URL inválida: segue com o host da requisição.
    }
  }
  const host = (req.get("x-forwarded-host") || req.get("host") || "").split(",")[0].trim();
  if (host) urls.add(`https://${host}${req.originalUrl}`);
  return Array.from(urls);
}

whatsappWebhook.post("/webhook", async (req: Request, res: Response) => {
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() ?? "";
  if (!authToken) {
    console.warn("[WhatsApp] Webhook recusado: TWILIO_AUTH_TOKEN não configurado.");
    return res.status(503).json({ error: "WhatsApp webhook disabled" });
  }
  if (!isValidTwilioSignature({
    authToken,
    signature: req.get("x-twilio-signature"),
    urls: webhookUrlCandidates(req),
    params: (req.body ?? {}) as Record<string, unknown>,
  })) {
    console.warn("[WhatsApp] Webhook recusado: assinatura do Twilio inválida ou ausente.");
    return res.status(403).json({ error: "Invalid signature" });
  }

  try {
    const { From, Body } = req.body;

    if (!From || !Body) {
      return res.status(400).json({ error: "Missing From or Body" });
    }

    // Extrair número de telefone (remover "whatsapp:" do Twilio)
    const phoneNumber = From.replace("whatsapp:", "").replace("+", "");

    console.log(`[WhatsApp] Mensagem recebida de +${phoneNumber}: ${Body}`);

    // Responder imediatamente ao Twilio
    res.status(200).json({
      success: true,
      message: "Mensagem recebida",
    });

    // Processar mensagem e enviar resposta de forma assíncrona
    try {
      // Simular chamada ao router de WhatsApp
      // Em uma implementação real, você poderia usar o contexto do tRPC
      const mensagem = Body.toLowerCase().trim();
      const input = Body.trim();

      let resposta = "";

      if (mensagem === "/start" || mensagem === "/menu") {
        resposta =
          "*Bem-vindo ao Parceria do Bem!* 🙏\n\n" +
          "Escolha uma opção:\n\n" +
          "1️⃣ /campanhas - Ver campanhas ativas\n" +
          "2️⃣ /criar - Criar nova campanha\n" +
          "3️⃣ /atualizar - Publicar atualização\n" +
          "4️⃣ /necessidade - Registrar necessidade\n" +
          "5️⃣ /ajuda - Ver ajuda\n" +
          "6️⃣ /menu - Ver este menu novamente";
      } else if (mensagem === "/campanhas") {
        resposta =
          "*Campanhas Ativas* 📋\n\n" +
          "🏗️ *Construção Hotel Recanto de Paz*\n" +
          "Arrecadado: R$ 0,00\n" +
          "Meta: R$ 10.000,00\n\n" +
          "Digite /criar para criar uma nova campanha\n" +
          "ou /menu para voltar ao menu principal";
      } else if (mensagem === "/criar") {
        resposta =
          "*Criar Nova Campanha* 📝\n\n" +
          "Qual é o *título* da sua campanha?\n" +
          "(Responda com o título e continuaremos)";
        whatsappService.updateConversation(phoneNumber, {
          step: "creating_campaign_title",
        });
      } else if (mensagem === "/ajuda") {
        resposta =
          "*Ajuda* ❓\n\n" +
          "/start - Menu principal\n" +
          "/campanhas - Ver campanhas\n" +
          "/criar - Criar campanha\n" +
          "/atualizar - Publicar atualização\n" +
          "/necessidade - Registrar necessidade\n" +
          "/ajuda - Ver ajuda";
      } else if (
        whatsappService
          .getConversation(phoneNumber)
          ?.step.includes("creating_campaign")
      ) {
        // Processar entrada do wizard de criação de campanha
        const state = whatsappService.getConversation(phoneNumber);

        if (state?.step === "creating_campaign_title") {
          resposta = `Ótimo! Campanha: "${input}"\n\nAgora descreva a campanha em uma frase:`;
          whatsappService.updateConversation(phoneNumber, {
            step: "creating_campaign_description",
            campaignData: {
              title: input,
            },
          });
        } else if (state?.step === "creating_campaign_description") {
          resposta = `Descrição: "${input}"\n\nQual é a meta em reais?\n(Ex: 10000)`;
          whatsappService.updateConversation(phoneNumber, {
            step: "creating_campaign_goal",
            campaignData: {
              ...state.campaignData,
              description: input,
            },
          });
        } else if (state?.step === "creating_campaign_goal") {
          const parsedGoal = Number.parseInt(input, 10);
          const goalInCents = Number.isNaN(parsedGoal) ? 0 : parsedGoal * 100;

          resposta =
            `Meta: R$ ${input},00\n\n` +
            `Qual é a categoria?\n` +
            `1️⃣ Moradia\n` +
            `2️⃣ Educação\n` +
            `3️⃣ Saúde\n` +
            `4️⃣ Alimentação\n` +
            `5️⃣ Infraestrutura\n` +
            `6️⃣ Outro`;
          whatsappService.updateConversation(phoneNumber, {
            step: "creating_campaign_category",
            campaignData: {
              ...state.campaignData,
              goal: goalInCents,
            },
          });
        } else if (state?.step === "creating_campaign_category") {
          const categories = [
            "moradia",
            "educacao",
            "saude",
            "alimentacao",
            "infraestrutura",
            "outro",
          ];
          const normalizedInput = input.toLowerCase();
          const categoryIndex = Number(normalizedInput);
          const category =
            Number.isInteger(categoryIndex) && categoryIndex >= 1 && categoryIndex <= categories.length
              ? categories[categoryIndex - 1]
              : categories.find((item) => item === normalizedInput) || "outro";
          const goalInCents =
            typeof state.campaignData?.goal === "number"
              ? state.campaignData.goal
              : Number.parseInt(String(state.campaignData?.goal ?? "0"), 10) || 0;
          const goalValue = goalInCents / 100;

          resposta =
            `✅ *Campanha Criada com Sucesso!*\n\n` +
            `📋 *${state.campaignData?.title}*\n` +
            `📝 ${state.campaignData?.description}\n` +
            `💰 Meta: R$ ${goalValue.toFixed(2)}\n` +
            `🏷️ Categoria: ${category}\n\n` +
            `/menu para voltar ao menu principal`;

          whatsappService.resetConversation(phoneNumber);
        }
      } else {
        resposta =
          `Desculpe, não entendi. 🤔\n\n` +
          `Comandos disponíveis:\n` +
          `/start - Menu principal\n` +
          `/campanhas - Ver campanhas\n` +
          `/criar - Criar campanha\n` +
          `/ajuda - Ver ajuda`;
      }

      // Enviar resposta
      if (resposta) {
        await sendWhatsAppMessage(phoneNumber, resposta);
      }
    } catch (error) {
      console.error("[WhatsApp] Erro ao processar mensagem:", error);
      await sendWhatsAppMessage(
        phoneNumber,
        "Desculpe, ocorreu um erro ao processar sua mensagem. Tente novamente."
      );
    }
  } catch (error) {
    console.error("[WhatsApp] Webhook error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Rota para validação do webhook (GET)
whatsappWebhook.get("/webhook", (req: Request, res: Response) => {
  res.status(200).json({
    status: "OK",
    message: "WhatsApp webhook is running",
  });
});


// Rota de teste (simular mensagem) — só em desenvolvimento.
whatsappWebhook.post("/test", async (req: Request, res: Response) => {
  if (process.env.NODE_ENV !== "development") {
    return res.status(404).json({ error: "Not found" });
  }
  try {
    const { phoneNumber, message } = req.body;

    if (!phoneNumber || !message) {
      return res.status(400).json({ error: "Missing phoneNumber or message" });
    }

    console.log(`[WhatsApp Test] ${phoneNumber}: ${message}`);

    // Aqui você testaria o processamento
    res.status(200).json({
      success: true,
      phoneNumber,
      message,
      note: "Test mode - integração com Twilio necessária",
    });
  } catch (error) {
    console.error("[WhatsApp Test] Error:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});
