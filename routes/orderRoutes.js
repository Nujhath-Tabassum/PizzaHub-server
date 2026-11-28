import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";

const router = express.Router();

// Place a new order
router.post("/", verifyToken, verifyRole("customer"), async (req, res) => {
  try {
    const {
      itemId,
      deliveryDate,
      deliveryAddress,
      message,
    } = req.body;

    // Validate required fields
    if (
      !itemId ||
      !deliveryDate ||
      typeof deliveryAddress !== "string" ||
      !deliveryAddress.trim()
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide all required order information.",
      });
    }

    // Validate menu item ID
    if (!ObjectId.isValid(itemId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    // Validate delivery date
    if (!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)) {
      return res.status(400).json({
        success: false,
        message: "Invalid delivery date.",
      });
    }

    const parsedDate = new Date(`${deliveryDate}T00:00:00.000Z`);

    if (
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== deliveryDate
    ) {
      return res.status(400).json({
        success: false,
        message: "Please provide a valid delivery date.",
      });
    }

    const db = getDB();

    // Find approved and available menu item
    const menuItem = await db.collection("menuItems").findOne({
      _id: new ObjectId(itemId),
      status: "approved",
      isAvailable: true,
    });

    if (!menuItem) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found or currently unavailable.",
      });
    }

    const customerId = req.user.id;
    const vendorId = menuItem.vendorId?.toString();

    // Prevent ordering own menu items
    if (vendorId === customerId) {
      return res.status(403).json({
        success: false,
        message: "You cannot order your own menu items.",
      });
    }

    // Prevent duplicate active orders
    const existingOrder = await db.collection("orders").findOne({
      itemId: new ObjectId(itemId),
      customerId,
      deliveryDate,
      status: { $in: ["pending", "accepted"] },
    });

    if (existingOrder) {
      return res.status(409).json({
        success: false,
        message:
          "You already have an active order for this item and delivery date.",
      });
    }

    // Create order
    const newOrder = {
      itemId: new ObjectId(itemId),
      itemName: menuItem.itemName,
      itemImage: menuItem.images?.[0] || "",
      price: menuItem.price,
      vendorId,
      customerId,
      deliveryDate,
      deliveryAddress: deliveryAddress.trim(),
      message: typeof message === "string" ? message.trim() : "",
      status: "pending",
      createdAt: new Date(),
    };

    const result = await db.collection("orders").insertOne(newOrder);

    res.status(201).json({
      success: true,
      message: "Your order has been placed successfully.",
      order: {
        ...newOrder,
        _id: result.insertedId.toString(),
        itemId: newOrder.itemId.toString(),
      },
    });
  } catch (error) {
    console.error("Place Order Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to place your order.",
    });
  }
});

// Get logged-in customer's orders
router.get(
  "/my",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const db = getDB();

      const orders = await db
        .collection("orders")
        .find({
          customerId: req.user.id,
        })
        .sort({ createdAt: -1 })
        .toArray();

      const formattedOrders = orders.map((order) => ({
        ...order,
        _id: order._id.toString(),
        itemId: order.itemId?.toString(),
      }));

      res.status(200).json({
        success: true,
        totalOrders: formattedOrders.length,
        orders: formattedOrders,
      });
    } catch (error) {
      console.error("Fetch Customer Orders Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch your orders.",
      });
    }
  }
);

// Cancel a pending order
router.patch(
  "/:id/cancel",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { id } = req.params;

      console.log("Cancellation Request Received");
      console.log("Order ID:", id);
      console.log("Customer ID:", req.user.id);

      // Validate order ID
      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      const db = getDB();
      const ordersCollection = db.collection("orders");

      // Find customer's order
      const order = await ordersCollection.findOne({
        _id: new ObjectId(id),
        customerId: req.user.id,
      });

      console.log("Order Before Cancellation:", order);

      if (!order) {
        return res.status(404).json({
          success: false,
          message: "Order not found.",
        });
      }

      // Only pending orders can be cancelled
      if (order.status !== "pending") {
        return res.status(400).json({
          success: false,
          message: "Only pending orders can be cancelled.",
        });
      }

      // Update order in MongoDB
      const result = await ordersCollection.updateOne(
        {
          _id: new ObjectId(id),
          customerId: req.user.id,
          status: "pending",
        },
        {
          $set: {
            status: "cancelled",
            cancelledAt: new Date(),
          },
        }
      );

      // Debugging information
      console.log("Cancellation Update Result:", result);
      console.log("Matched Count:", result.matchedCount);
      console.log("Modified Count:", result.modifiedCount);

      if (result.modifiedCount !== 1) {
        return res.status(409).json({
          success: false,
          message: "This order could not be cancelled. Please try again.",
        });
      }

      // Verify the updated MongoDB document
      const updatedOrder = await ordersCollection.findOne({
        _id: new ObjectId(id),
        customerId: req.user.id,
      });

      console.log("Order After Cancellation:", updatedOrder);

      if (!updatedOrder || updatedOrder.status !== "cancelled") {
        return res.status(500).json({
          success: false,
          message: "Order cancellation could not be verified.",
        });
      }

      res.status(200).json({
        success: true,
        message: "Order cancelled successfully.",
        order: {
          _id: updatedOrder._id.toString(),
          status: updatedOrder.status,
          cancelledAt: updatedOrder.cancelledAt,
        },
      });
    } catch (error) {
      console.error("Cancel Order Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to cancel order.",
      });
    }
  }
);

export default router;