import {
  Box,
  Card,
  Layout,
  Link,
  List,
  Page,
  Text,
  BlockStack,
  InlineStack,
  Button,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, useRevalidator } from "@remix-run/react";
import { listSanityWebhookLogs } from "../sanity-webhook-log.server";
import db from "../db.server";

const SHOP_DOMAIN = process.env.SHOP_DOMAIN || "mstore7777.myshopify.com";
const OFFLINE_SESSION_ID = `offline_${SHOP_DOMAIN}`;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const offlineSession = await db.session.findUnique({
    where: { id: OFFLINE_SESSION_ID },
    select: { id: true, shop: true, scope: true },
  });
  return json({
    logs: listSanityWebhookLogs(50),
    hasOfflineSession: Boolean(offlineSession?.id),
    offlineSessionId: OFFLINE_SESSION_ID,
  });
};

export default function AdditionalPage() {
  const { logs, hasOfflineSession, offlineSessionId } =
    useLoaderData<typeof loader>();
  const revalidator = useRevalidator();

  return (
    <Page>
      <TitleBar title="Additional page" />
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <InlineStack align="space-between" blockAlign="center">
                <Text as="h2" variant="headingMd">
                  Sanity webhook log
                </Text>
                <Button
                  onClick={() => revalidator.revalidate()}
                  loading={revalidator.state === "loading"}
                >
                  Refresh
                </Button>
              </InlineStack>

              {!hasOfflineSession && (
                <Box
                  padding="400"
                  background="bg-surface-critical"
                  borderRadius="200"
                >
                  <Text as="p" variant="bodyMd" fontWeight="semibold">
                    Offline token not found
                  </Text>
                  <Text as="p" variant="bodyMd">
                    The webhook needs an offline session to create blogs. Open this
                    app from Shopify Admin (Apps → Sanity Sync) and load any
                    page so the app can save the token. If you just reinstalled,
                    open the app once from the store — that will create the
                    session.
                  </Text>
                  <Text as="p" variant="bodyMd" tone="subdued">
                    Session ID we look for: <code>{offlineSessionId}</code>
                  </Text>
                </Box>
              )}

              {logs.length === 0 ? (
                <Text as="p" variant="bodyMd">
                  No events yet. Create a document in Sanity to trigger the webhook.
                </Text>
              ) : (
                <Box
                  padding="400"
                  background="bg-surface-active"
                  borderWidth="025"
                  borderRadius="200"
                  borderColor="border"
                  overflowX="scroll"
                >
                  <pre style={{ margin: 0 }}>
                    <code>{JSON.stringify(logs, null, 2)}</code>
                  </pre>
                </Box>
              )}
            </BlockStack>
          </Card>
        </Layout.Section>
        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="200">
              <Text as="h2" variant="headingMd">
                Webhook status
              </Text>
              <Text as="p" variant="bodyMd">
                {hasOfflineSession
                  ? "Offline session found — webhook can create blogs."
                  : "No offline session — open the app from the store first."}
              </Text>
            </BlockStack>
          </Card>
          <Card>
            <BlockStack gap="200">
              <Text as="h2" variant="headingMd">
                Resources
              </Text>
              <List>
                <List.Item>
                  <Link
                    url="https://shopify.dev/docs/apps/design-guidelines/navigation#app-nav"
                    target="_blank"
                    removeUnderline
                  >
                    App nav best practices
                  </Link>
                </List.Item>
              </List>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}

function Code({ children }: { children: React.ReactNode }) {
  return (
    <Box
      as="span"
      padding="025"
      paddingInlineStart="100"
      paddingInlineEnd="100"
      background="bg-surface-active"
      borderWidth="025"
      borderColor="border"
      borderRadius="100"
    >
      <code>{children}</code>
    </Box>
  );
}
