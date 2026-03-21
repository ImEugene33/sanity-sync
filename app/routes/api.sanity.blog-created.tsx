import type { ActionFunctionArgs } from "@remix-run/node";
import { apiVersion, sessionStorage } from "../shopify.server";
import { addSanityWebhookLog } from "../sanity-webhook-log.server";
import db from "../db.server";

/** Safe access to sync table (works even if Prisma client wasn't regenerated after migration). */
async function findExistingSync(
  sanityDocumentId: string,
): Promise<{ shopifyArticleId: string } | null> {
  try {
    const sync = (db as any).sanityArticleSync;
    if (!sync?.findUnique) return null;
    return await sync.findUnique({
      where: { sanityDocumentId },
      select: { shopifyArticleId: true },
    });
  } catch {
    return null;
  }
}

async function saveSync(
  shop: string,
  sanityDocumentId: string,
  shopifyArticleId: string,
): Promise<void> {
  try {
    const sync = (db as any).sanityArticleSync;
    if (!sync?.create) return;
    await sync.create({
      data: {
        id: sanityDocumentId,
        sanityDocumentId,
        shopifyArticleId,
        shop,
      },
    });
  } catch (e) {
    addSanityWebhookLog("error", "Failed to save sync record", {
      error: String(e),
    });
  }
}

/** Sanity draft documents have _id like "drafts.xxx" — we only create in Shopify when published (no drafts. prefix). */
function canonicalSanityId(id: string | undefined): string | null {
  if (!id || typeof id !== "string") return null;
  return id.startsWith("drafts.") ? id.slice(7) : id;
}

const SHOP = process.env.SHOP_DOMAIN || "mstore7777.myshopify.com";
const ADMIN_API_VERSION = apiVersion;
const BLOG_HANDLE = process.env.SHOPIFY_BLOG_HANDLE || "news";
const BLOG_ID_GID = process.env.SHOPIFY_BLOG_ID;
const ARTICLE_AUTHOR = process.env.ARTICLE_AUTHOR_NAME || "Sanity";

function slugify(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 255);
}

function pickArticleFields(body: any): {
  title: string;
  handle?: string;
  bodyHtml?: string;
  imageUrl?: string;
  imageAlt?: string;
} {
  const title =
    body?.title ??
    body?.name ??
    body?.document?.title ??
    body?._id ??
    "Untitled post";

  const handle =
    body?.handle ??
    body?.slug?.current ??
    body?.document?.slug?.current ??
    (typeof title === "string" ? slugify(title) : undefined);

  const bodyHtml =
    body?.body ??
    body?.bodyHtml ??
    body?.content ??
    body?.document?.body ??
    body?.excerpt ??
    "";

  const imageUrl =
    body?.imageUrl ??
    body?.image?.url ??
    body?.mainImage?.asset?.url ??
    body?.mainImage?.url ??
    body?.coverImage?.asset?.url ??
    body?.coverImage?.url ??
    (typeof body?.image === "string" ? body.image : undefined);

  const imageAlt =
    body?.imageAlt ??
    body?.image?.alt ??
    body?.mainImage?.alt ??
    body?.coverImage?.alt;

  return {
    title: String(title),
    handle: handle ? String(handle) : undefined,
    bodyHtml: bodyHtml ? String(bodyHtml) : undefined,
    imageUrl: imageUrl ? String(imageUrl) : undefined,
    imageAlt: imageAlt ? String(imageAlt) : undefined,
  };
}

async function getBlogId(
  session: { accessToken: string },
): Promise<string | null> {
  if (BLOG_ID_GID?.startsWith("gid://")) {
    return BLOG_ID_GID;
  }

  const query = `#graphql
    query GetBlogs {
      blogs(first: 50) {
        edges {
          node {
            id
            handle
            title
          }
        }
      }
    }
  `;
  const resp = await fetch(
    `https://${SHOP}/admin/api/${ADMIN_API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": session.accessToken,
      },
      body: JSON.stringify({ query }),
    },
  );
  const json = await resp.json().catch(() => ({}));
  const edges = json?.data?.blogs?.edges ?? [];
  const handleLower = BLOG_HANDLE.toLowerCase();
  const blog = edges.find(
    (e: any) => e?.node?.handle?.toLowerCase() === handleLower,
  );
  if (blog?.node?.id) return blog.node.id;
  addSanityWebhookLog("info", "Blogs from Shopify (for debug)", {
    count: edges.length,
    handles: edges.map((e: any) => e?.node?.handle),
    lookingFor: BLOG_HANDLE,
  });
  return null;
}

async function shopifyGraphql(
  accessToken: string,
  query: string,
  variables?: Record<string, unknown>,
) {
  const resp = await fetch(
    `https://${SHOP}/admin/api/${ADMIN_API_VERSION}/graphql.json`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Shopify-Access-Token": accessToken,
      },
      body: JSON.stringify({ query, variables }),
    },
  );
  const json = await resp.json().catch(() => ({}));
  return { resp, json };
}

async function findArticleIdByHandle(
  accessToken: string,
  handle: string,
): Promise<string | null> {
  // Better than blog(id).articles(): global article search by handle
  // avoids pagination/filtering mismatches.
  const query = `#graphql
    query FindArticleByHandle($query: String!) {
      articles(first: 10, query: $query) {
        edges {
          node {
            id
            handle
          }
        }
      }
    }
  `;

  const { json } = await shopifyGraphql(accessToken, query, {
    query: `handle:${handle}`,
  });

  const edges = json?.data?.articles?.edges ?? [];
  const wanted = handle.toLowerCase();
  const match = edges.find(
    (e: any) => e?.node?.handle?.toLowerCase() === wanted,
  );
  return match?.node?.id ?? null;
}

export const action = async ({ request }: ActionFunctionArgs) => {
  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const url = new URL(request.url);
  console.log("[Sanity webhook] Hit:", url.pathname, new Date().toISOString());
  addSanityWebhookLog("info", "Webhook received", { path: url.pathname });

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    body = { raw: await request.text() };
  }

  addSanityWebhookLog("info", "Raw Sanity payload (full body)", { body });

  // Use canonical id (strip drafts.) so we create one article per document whether webhook fires on draft or publish
  const canonicalId = canonicalSanityId(body?._id);
  if (!canonicalId) {
    addSanityWebhookLog("error", "Missing _id in payload", {});
    return new Response(
      JSON.stringify({ ok: false, error: "Missing _id" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // Stable Shopify handle to prevent duplicates when Sanity title/slug changes.
  // We base it on the Sanity document id (without `drafts.` prefix), so it stays constant.
  const shopifyArticleHandle = `sanity-${slugify(canonicalId)}`;

  const existing = await findExistingSync(canonicalId);

  const { title, handle: sanityHandle, bodyHtml, imageUrl, imageAlt } =
    pickArticleFields(body);
  addSanityWebhookLog("info", "Parsed article fields", {
    title,
    sanityHandle,
    shopifyArticleHandle,
    bodyHtmlLength: bodyHtml?.length ?? 0,
    imageUrl: imageUrl ? "(set)" : undefined,
  });

  const offlineSessionId = `offline_${SHOP}`;
  const session = await sessionStorage.loadSession(offlineSessionId);

  if (!session?.accessToken) {
    console.log("[Sanity webhook] Missing offline session:", offlineSessionId);
    addSanityWebhookLog("error", "Missing offline access token", {
      offlineSessionId,
    });
    return new Response(
      JSON.stringify({
        ok: false,
        error:
          "Missing offline access token. Open the app from Shopify Admin once.",
      }),
      { status: 401, headers: { "Content-Type": "application/json" } },
    );
  }

  const blogId = await getBlogId({ accessToken: session.accessToken! });
  if (!blogId) {
    addSanityWebhookLog("error", "Blog not found", {
      SHOPIFY_BLOG_HANDLE: BLOG_HANDLE,
      SHOPIFY_BLOG_ID: BLOG_ID_GID || "(not set)",
    });
    return new Response(
      JSON.stringify({
        ok: false,
        error: `Blog not found. Set SHOPIFY_BLOG_HANDLE (e.g. "news") or SHOPIFY_BLOG_ID (gid://shopify/Blog/...) in .env`,
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const articleInput: Record<string, unknown> = {
    blogId,
    title,
    author: { name: ARTICLE_AUTHOR },
  };
  articleInput.handle = shopifyArticleHandle;
  if (bodyHtml) articleInput.body = bodyHtml;
  if (imageUrl)
    articleInput.image = {
      url: imageUrl,
      altText: imageAlt || title,
    };

  const createMutation = `#graphql
    mutation CreateArticle($article: ArticleCreateInput!) {
      articleCreate(article: $article) {
        article {
          id
          title
          handle
        }
        userErrors {
          code
          field
          message
        }
      }
    }
  `;

  const updateMutation = `#graphql
    mutation UpdateArticle($id: ID!, $article: ArticleUpdateInput!) {
      articleUpdate(id: $id, article: $article) {
        article {
          id
          title
          handle
        }
        userErrors {
          code
          field
          message
        }
      }
    }
  `;

  const updateInput: Record<string, unknown> = {
    title,
    author: { name: ARTICLE_AUTHOR },
  };
  updateInput.handle = shopifyArticleHandle;
  if (bodyHtml) updateInput.body = bodyHtml;
  if (imageUrl)
    updateInput.image = {
      url: imageUrl,
      altText: imageAlt || title,
    };

  let operation = "create";
  let resp: Response;
  let json: any;

  // Robust idempotency: always match existing Shopify Article by stable handle.
  const articleIdByHandle = await findArticleIdByHandle(
    session.accessToken!,
    shopifyArticleHandle,
  );

  if (articleIdByHandle) {
    operation = "update(existing_by_handle)";
    ({ resp, json } = await shopifyGraphql(
      session.accessToken!,
      updateMutation,
      { id: articleIdByHandle, article: updateInput },
    ));
  } else {
    ({ resp, json } = await shopifyGraphql(
      session.accessToken!,
      createMutation,
      { article: articleInput },
    ));
  }

  let graphqlErrors = json?.errors ?? [];
  let userErrors =
    operation.startsWith("update")
      ? json?.data?.articleUpdate?.userErrors ?? []
      : json?.data?.articleCreate?.userErrors ?? [];
  let article =
    operation.startsWith("update")
      ? json?.data?.articleUpdate?.article ?? null
      : json?.data?.articleCreate?.article ?? null;

  // If we raced and handle was taken, re-fetch and update.
  const takenHandle = userErrors.some(
    (e: any) =>
      e?.code === "TAKEN" &&
      Array.isArray(e?.field) &&
      e.field.includes("handle"),
  );
  if (operation === "create" && takenHandle && shopifyArticleHandle) {
    const articleId = await findArticleIdByHandle(
      session.accessToken!,
      shopifyArticleHandle,
    );
    if (articleId) {
      operation = "update(after_taken)";
      ({ resp, json } = await shopifyGraphql(
        session.accessToken!,
        updateMutation,
        { id: articleId, article: updateInput },
      ));

      graphqlErrors = json?.errors ?? [];
      userErrors = json?.data?.articleUpdate?.userErrors ?? [];
      article = json?.data?.articleUpdate?.article ?? null;
    }
  }

  addSanityWebhookLog("info", "Shopify full response (raw)", {
    status: resp.status,
    ok: resp.ok,
    operation,
    fullResponse: json,
  });
  addSanityWebhookLog("info", "article upsert parsed", {
    operation,
    graphqlErrors,
    userErrors,
    article,
  });

  const hasError =
    !resp.ok || graphqlErrors.length > 0 || userErrors.length > 0;
  if (hasError) {
    addSanityWebhookLog("error", "article upsert failed", {
      operation,
      graphqlErrors,
      userErrors,
    });
    return new Response(
      JSON.stringify({
        ok: false,
        errors: graphqlErrors.length ? graphqlErrors : userErrors,
        article,
      }),
      {
        status: graphqlErrors.some(
          (e: any) => e?.extensions?.code === "ACCESS_DENIED",
        )
          ? 403
          : 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }

  addSanityWebhookLog("info", "article upsert succeeded", { operation, article });

  if (article?.id) {
    await saveSync(SHOP, canonicalId, article.id);
  }

  return new Response(JSON.stringify({ ok: true, article }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
};
