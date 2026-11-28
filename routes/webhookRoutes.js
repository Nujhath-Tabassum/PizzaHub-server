import express from "express";
import { ObjectId } from "mongodb";
import { getStripe } from "../config/stripe.js";
import { getDB } from "../config/db.js";

const router = express.Router();

// Find a vendor using their Better Auth user ID
const getVendorQuery = (vendorId) => {
  if (ObjectId.isValid(vendorId)) {
    return { _id: new ObjectId(vendorId) };
  }

  return { _id: vendorId };
};

// Get vendor ID from a Stripe subscription
const getVendorId = (subscription) => {
  return subscription.metadata?.vendorId;
};

// Update vendor subscription information
const updateVendorSubscription = async (
  db,
  vendorId,
  subscription
) => {
  if (!vendorId) {
    throw new Error("Vendor ID missing from Stripe metadata.");
  }

  const isPremium =
    subscription.status === "active" ||
    subscription.status === "trialing";

  const expiry = subscription.items?.data?.[0]?.current_period_end;

  await db.collection("user").updateOne(
    getVendorQuery(vendorId),
    {
      $set: {
        subscriptionPlan: isPremium ? "premium" : "free",
        subscriptionExpiresAt: expiry
          ? new Date(expiry * 1000)
          : null,
        stripeSubscriptionId: subscription.id,
        updatedAt: new Date(),
      },
    }
  );
};

// Save or update a subscription transaction
const saveTransaction = async (db, transaction) => {
  const filter = transaction.stripeInvoiceId
    ? { stripeInvoiceId: transaction.stripeInvoiceId }
    : { stripeEventId: transaction.stripeEventId };

  await db.collection("transactions").updateOne(
    filter,
    {
      $set: {
        ...transaction,
        updatedAt: new Date(),
      },
      $setOnInsert: {
        createdAt: new Date(),
      },
    },
    { upsert: true }
  );
};

// Stripe webhook endpoint
router.post(
  "/stripe",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!webhookSecret) {
      console.error("Stripe webhook secret is missing.");

      return res.status(500).json({
        success: false,
        message: "Webhook configuration is missing.",
      });
    }

    const signature = req.headers["stripe-signature"];

    let event;

    try {
      const stripe = getStripe();

      event = stripe.webhooks.constructEvent(
        req.body,
        signature,
        webhookSecret
      );
    } catch (error) {
      console.error("Webhook verification failed:", error.message);

      return res.status(400).json({
        success: false,
        message: "Invalid Stripe webhook signature.",
      });
    }

    try {
      const db = getDB();
      const stripe = getStripe();

      // Check whether this event was already processed
      const existingEvent = await db
        .collection("stripeWebhookEvents")
        .findOne({ eventId: event.id });

      if (existingEvent) {
        return res.status(200).json({
          received: true,
          message: "Event already processed.",
        });
      }

      switch (event.type) {
        // Checkout completed
        case "checkout.session.completed": {
          const session = event.data.object;

          if (session.mode !== "subscription") break;

          const vendorId = session.metadata?.vendorId;

          if (
            !vendorId ||
            session.client_reference_id !== vendorId
          ) {
            throw new Error("Invalid vendor information in Checkout session.");
          }

          if (
            session.payment_status !== "paid" &&
            session.payment_status !== "no_payment_required"
          ) {
            console.log("Checkout completed but payment is not confirmed.");
            break;
          }

          const subscription = await stripe.subscriptions.retrieve(
            session.subscription
          );

          if (subscription.metadata?.vendorId !== vendorId) {
            throw new Error("Subscription vendor verification failed.");
          }

          await updateVendorSubscription(
            db,
            vendorId,
            subscription
          );

          console.log("Vendor Premium activated:", vendorId);

          break;
        }

        // Successful subscription payment
        case "invoice.paid": {
          const invoice = event.data.object;

          const subscriptionId =
            invoice.subscription ||
            invoice.parent?.subscription_details?.subscription;

          if (!subscriptionId) break;

          const subscription = await stripe.subscriptions.retrieve(
            subscriptionId
          );

          const vendorId = getVendorId(subscription);

          if (!vendorId) {
            throw new Error("Vendor ID missing from subscription.");
          }

          await updateVendorSubscription(
            db,
            vendorId,
            subscription
          );

          await saveTransaction(db, {
            stripeInvoiceId: invoice.id,
            stripeSubscriptionId: subscriptionId,
            stripeEventId: event.id,
            vendorId,
            plan: "premium",
            amount: invoice.amount_paid / 100,
            currency: invoice.currency,
            status: "paid",
            type: "subscription",
          });

          console.log("Subscription payment recorded:", vendorId);

          break;
        }

        // Failed subscription payment
        case "invoice.payment_failed": {
          const invoice = event.data.object;

          const subscriptionId =
            invoice.subscription ||
            invoice.parent?.subscription_details?.subscription;

          let vendorId = null;

          if (subscriptionId) {
            const subscription =
              await stripe.subscriptions.retrieve(subscriptionId);

            vendorId = getVendorId(subscription);
          }

          await saveTransaction(db, {
            stripeInvoiceId: invoice.id,
            stripeSubscriptionId: subscriptionId || null,
            stripeEventId: event.id,
            vendorId,
            plan: "premium",
            amount: invoice.amount_due / 100,
            currency: invoice.currency,
            status: "failed",
            type: "subscription",
          });

          console.log("Subscription payment failed:", vendorId);

          break;
        }

        // Subscription updated
        case "customer.subscription.updated": {
          const subscription = event.data.object;
          const vendorId = getVendorId(subscription);

          if (!vendorId) {
            throw new Error("Vendor ID missing from subscription.");
          }

          await updateVendorSubscription(
            db,
            vendorId,
            subscription
          );

          console.log("Subscription updated:", vendorId);

          break;
        }

        // Subscription cancelled or deleted
        case "customer.subscription.deleted": {
          const subscription = event.data.object;
          const vendorId = getVendorId(subscription);

          if (!vendorId) {
            throw new Error("Vendor ID missing from subscription.");
          }

          await db.collection("user").updateOne(
            getVendorQuery(vendorId),
            {
              $set: {
                subscriptionPlan: "free",
                subscriptionExpiresAt: null,
                updatedAt: new Date(),
              },
              $unset: {
                stripeSubscriptionId: "",
              },
            }
          );

          console.log("Vendor subscription cancelled:", vendorId);

          break;
        }

        default:
          console.log("Unhandled Stripe event:", event.type);
      }

      // Record successfully processed event
      await db.collection("stripeWebhookEvents").insertOne({
        eventId: event.id,
        eventType: event.type,
        processedAt: new Date(),
      });

      return res.status(200).json({
        received: true,
      });
    } catch (error) {
      console.error("Webhook processing error:", error);

      return res.status(500).json({
        success: false,
        message: "Webhook processing failed.",
      });
    }
  }
);

export default router;