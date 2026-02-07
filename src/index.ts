import express, { response, type Request, type Response } from "express";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import docusign from "docusign-esign";
import fs from "fs";
import { getStorageInstance } from "./configs/firebase.js"; // your Firebase helper
import crypto from "crypto";
import session from "express-session";
import { testStorageConnection } from "./configs/firebase.js";
dotenv.config();
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: "10mb" })); // make sure PDF bytes fit
app.use(
  session({
    secret: process.env.SECRET!,
    resave: true,
    saveUninitialized: true,
  }),
);
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, "public")));

// if want from email use this

// app.post("/form", async (_req: Request, res: Response) => {
//   try {
//     await checkToken(_req); // still needed to get access token

//     const { name, email } = _req.body;

//     const envelopesApi = getEnvelopesApi(_req);

//     // Create the envelope for email signing
//     const envelope = makeEnvelope(name, email); // makeEnvelope no longer has clientUserId

//     const envelopeResult = await envelopesApi.createEnvelope(
//       process.env.ACCOUNT_ID!,
//       { envelopeDefinition: envelope }
//     );

//     const envelopeId = envelopeResult.envelopeId!;
//     console.log("Envelope created and sent via email:", envelopeId);

//     // For email signing, no recipient view URL or redirect needed
//     return res.send(`Envelope created and email sent to ${email}. Envelope ID: ${envelopeId}`);
//   } catch (err: any) {
//     console.error("Error in /form:", err);
//     return res.status(500).send(err.message || "Something went wrong");
//   }
// });

app.post("/form", async (_req: Request, res: Response) => {
  try {
    await checkToken(_req);

    const { name, email } = _req.body;

    const envelopesApi = getEnvelopesApi(_req);
    const envelope = makeEnvelope(name, email);

    const envelopeResult = await envelopesApi.createEnvelope(
      process.env.ACCOUNT_ID!,
      { envelopeDefinition: envelope },
    );

    const envelopeId = envelopeResult.envelopeId!;
    console.log("Envelope created:", envelopeId);

    const viewRequest = makeRecipientViewRequest(name, email);
    const viewResult = await envelopesApi.createRecipientView(
      process.env.ACCOUNT_ID!,
      envelopeId,
      { recipientViewRequest: viewRequest },
    );

    const redirectUrl = viewResult.url!;
    console.log("Recipient view URL:", redirectUrl);
    return res.redirect(redirectUrl);
  } catch (err: any) {
    console.error("Error in /form:", err);
    return res.status(500).send(err.message || "Something went wrong");
  }
});

async function downloadSignedPdf(envelopeId: string) {
  const dsApiClient = new docusign.ApiClient();
  dsApiClient.setBasePath(
    process.env.BASE_PATH || "https://demo.docusign.net/restapi",
  );

  const results = await dsApiClient.requestJWTUserToken(
    process.env.INTEGRATION_KEY!,
    process.env.USER_ID!,
    ["signature", "impersonation"],
    fs.readFileSync(path.join(__dirname, "private.key")),
    3600,
  );

  dsApiClient.addDefaultHeader(
    "Authorization",
    "Bearer " + results.body.access_token,
  );

  const envelopesApi = new docusign.EnvelopesApi(dsApiClient);

  const pdfBytes = await envelopesApi.getDocument(
    process.env.ACCOUNT_ID!,
    envelopeId,
    "combined",
    {},
  );

  return pdfBytes;
}

app.post("/webhooks/docusign", async (req: Request, res: Response) => {
  res.sendStatus(200); // immediately acknowledge DocuSign

  console.log("Request received from DocuSign:", req.body);

  if (req.body?.event !== "envelope-completed") return;

  // Generate random ID for now
  const randomId = crypto.randomBytes(4).toString("hex");

  // Use data from webhook body for employee info
  const employeeName = req.body?.data?.employeeName || "Unknown";
  const employeeId = req.body?.data?.employeeId || randomId;

  try {
    // Step 1: Get PDF bytes from DocuSign (your existing function)
    const pdfBytes = await downloadSignedPdf(req.body?.data?.envelopeId);

    // Step 2: Build file name & path in Firebase Storage
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const fileName = `signed-offer-${employeeId}-${timestamp}.pdf`;
    const filePath = `Signed-Offer-Letters/${fileName}`;

    // Step 3: Upload PDF to Firebase Storage with metadata
    const bucket = getStorageInstance().bucket();
    await bucket.file(filePath).save(pdfBytes, {
      contentType: "application/pdf",
      metadata: {
        metadata: {
          employeeId,
          employeeName,
          createdAt: new Date().toISOString(),
          originalFileName: fileName,
        },
      },
    });

    // Step 4: Get a signed URL for private access (valid 1 hour)
    const file = bucket.file(filePath);
    const [signedUrl] = await file.getSignedUrl({
      action: "read",
      expires: Date.now() + 1000 * 60 * 60, // 1 hour
    });

    console.log("PDF uploaded to Firebase Storage:", filePath);
    console.log("Signed URL:", signedUrl);
  } catch (err) {
    console.error("Failed to upload PDF:", err);
  }
});

const getEnvelopesApi = (_req: Request) => {
  const dsApiClient = new docusign.ApiClient();
  dsApiClient.setBasePath(
    process.env.BASE_PATH || "https://demo.docusign.net/restapi",
  );
  dsApiClient.addDefaultHeader(
    "Authorization",
    "Bearer " + _req.session.access_token,
  );
  return new docusign.EnvelopesApi(dsApiClient);
};

function makeEnvelope(ApplicantName: string, ApplicantEmail: string) {
  const env = new docusign.EnvelopeDefinition();
  env.templateId = process.env.TEMPLATE_ID!;
  env.status = "sent";
  const signer1 = new docusign.TemplateRole();
  signer1.email = ApplicantEmail;
  signer1.name = ApplicantName;
  signer1.clientUserId = process.env.CLIENT_USER_ID!;
  signer1.recipientId = "1";
  signer1.roleName = "Applicant";
  env.templateRoles = [signer1];

  return env;
}

// For the Email flow and remove makeRecipientViewRequest from the code
// function makeEnvelope(ApplicantName: string, ApplicantEmail: string) {
//   const env = new docusign.EnvelopeDefinition();

//   // Use your template
//   env.templateId = process.env.TEMPLATE_ID!;

//   // "sent" means DocuSign will send the email immediately
//   env.status = "sent";

//   // Set up signer role
//   const signer1 = new docusign.TemplateRole();
//   signer1.email = ApplicantEmail;
//   signer1.name = ApplicantName;
//   signer1.recipientId = "1";     // required
//   signer1.roleName = "Applicant"; // must match role in template

//   // Assign roles to envelope
//   env.templateRoles = [signer1];

//   return env;
// }

function makeRecipientViewRequest(name: string, email: string) {
  const viewRequest = new docusign.RecipientViewRequest();
  viewRequest.returnUrl = "http://localhost:3000/success";
  viewRequest.authenticationMethod = "none";
  viewRequest.email = email;
  viewRequest.userName = name;
  viewRequest.clientUserId = process.env.CLIENT_USER_ID!;
  return viewRequest;
}

const checkToken = async (_req: Request) => {
  if (_req.session.access_token && Date.now() < _req.session.expires_at!) {
    console.log("re-using access-token", _req.session.access_token);
  } else {
    console.log("Generating New Access Token");

    let dsApiClient = new docusign.ApiClient();
    dsApiClient.setBasePath(
      process.env.BASE_PATH || "https://demo.docusign.net/restapi",
    );
    const results = await dsApiClient.requestJWTUserToken(
      process.env.INTEGRATION_KEY!,
      process.env.USER_ID!,
      ["signature", "impersonation"],
      fs.readFileSync(path.join(__dirname, "private.key")),
      3600,
    );
    console.log(results.body);

    _req.session.access_token = results.body.access_token;
    _req.session.expires_at =
      Date.now() + (results.body.expires_in - 60) * 1000;
  }
};

app.get("/", async (_req, res) => {
  await checkToken(_req);
  res.sendFile(path.join(__dirname, "public", "main.html"));
});

app.get("/success", (_req: Request, res: Response) => {
  res.send("SUCCESS");
});

testStorageConnection();
//https://account-d.docusign.com/oauth/auth?response_type=code&scope=signature%20impersonation&client_id=a6b2e40d-f612-49f1-9033-ec90b5f3aae9&redirect_uri=http://localhost:3000/

app.listen(3000, () => {
  console.log(
    "Server running on http://localhost:3000 User Having",
    process.env.USER_ID,
  );
});
