import express from "express";
import { ObjectId } from "mongodb";

import { getStripe } from "../config/stripe.js";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";

const router = express.Router();

router.post(
  "/create-checkout-session",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const db = getDB();
      const stripe = getStripe();

      const vendorId = req.user.id;

      // Find vendor using either ObjectId or string ID
      const vendorQuery = ObjectId.isValid(vendorId)
        ? {
            $or: [
              { _id: new ObjectId(vendorId) },
              { _id: vendorId },
            ],
          }
        : { _id: vendorId };

      const vendor = await db.collection("user").findOne(vendorQuery);

      if (!vendor || vendor.role !== "vendor") {
        return res.status(404).json({
          success: false,
          message: "Vendor account not found.",
        });
      }

      if (vendor.isBlocked) {
        return res.status(403).json({
          success: false,
          message: "Your account is blocked.",
        });
      }

      if (vendor.subscriptionPlan === "premium") {
        return res.status(400).json({
          success: false,
          message: "You already have a Premium subscription.",
        });
      }

      const priceId = process.env.STRIPE_PREMIUM_PRICE_ID;
      const clientUrl = process.env.CLIENT_URL;

      if (!priceId || !priceId.startsWith("price_")) {
        throw new Error("A valid Stripe Premium Price ID is required.");
      }

      if (!clientUrl) {
        throw new Error("CLIENT_URL is not configured.");
      }

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [
          {
            price: priceId,
            quantity: 1,
          },
        ],
        client_reference_id: vendorId,
        customer_email: vendor.email,
        metadata: {
          vendorId,
        },
        subscription_data: {
          metadata: {
            vendorId,
          },
        },
        success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl}/payment/cancel`,
      });

      return res.status(200).json({
        success: true,
        url: session.url,
      });
    } catch (error) {
      console.error("Stripe Checkout Error:", error);

      return res.status(500).json({
        success: false,
        message: "Unable to create subscription checkout session.",
      });
    }
  }
);

export default router;