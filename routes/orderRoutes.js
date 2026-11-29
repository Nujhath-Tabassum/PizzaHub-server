
import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { sendEmail } from "../utils/sendEmail.js";

const router = express.Router();

// ==========================================
// SAVED DELIVERY ADDRESSES
// ==========================================

// Get customer's saved addresses
router.get(
  "/addresses",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const db = getDB();

      const addresses = await db
        .collection("savedAddresses")
        .find({ customerId: req.user.id })
        .sort({ isDefault: -1, createdAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        addresses: addresses.map((address) => ({
          ...address,
          _id: address._id.toString(),
        })),
      });
    } catch (error) {
      console.error("Fetch Addresses Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch saved addresses.",
      });
    }
  }
);

// Save a new address
router.post(
  "/addresses",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { label, address, isDefault } = req.body;

      if (
        typeof label !== "string" ||
        !label.trim() ||
        typeof address !== "string" ||
        !address.trim()
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide an address label and delivery address.",
        });
      }

      if (label.trim().length > 30 || address.trim().length > 300) {
        return res.status(400).json({
          success: false,
          message: "Address label or delivery address is too long.",
        });
      }

      const db = getDB();
      const collection = db.collection("savedAddresses");

      const customerId = req.user.id;

      const existingCount = await collection.countDocuments({
        customerId,
      });

      // First saved address automatically becomes the default
      const shouldBeDefault = Boolean(isDefault) || existingCount === 0;

      if (shouldBeDefault) {
        await collection.updateMany(
          { customerId },
          { $set: { isDefault: false } }
        );
      }

      const newAddress = {
        customerId,
        label: label.trim(),
        address: address.trim(),
        isDefault: shouldBeDefault,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await collection.insertOne(newAddress);

      res.status(201).json({
        success: true,
        message: "Address saved successfully.",
        address: {
          ...newAddress,
          _id: result.insertedId.toString(),
        },
      });
    } catch (error) {
      console.error("Save Address Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to save address.",
      });
    }
  }
);

// Update a saved address
router.patch(
  "/addresses/:id",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { label, address, isDefault } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid address ID.",
        });
      }

      if (
        label !== undefined &&
        (typeof label !== "string" || !label.trim() || label.trim().length > 30)
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid address label.",
        });
      }

      if (
        address !== undefined &&
        (typeof address !== "string" ||
          !address.trim() ||
          address.trim().length > 300)
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a valid delivery address.",
        });
      }

      if (
        isDefault !== undefined &&
        typeof isDefault !== "boolean"
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid default address value.",
        });
      }

      const db = getDB();
      const collection = db.collection("savedAddresses");
      const customerId = req.user.id;

      const existingAddress = await collection.findOne({
        _id: new ObjectId(id),
        customerId,
      });

      if (!existingAddress) {
        return res.status(404).json({
          success: false,
          message: "Address not found.",
        });
      }

      const updates = {
        updatedAt: new Date(),
      };

      if (label !== undefined) updates.label = label.trim();
      if (address !== undefined) updates.address = address.trim();

      if (isDefault === true) {
        await collection.updateMany(
          { customerId },
          { $set: { isDefault: false } }
        );

        updates.isDefault = true;
      } else if (isDefault === false) {
        updates.isDefault = false;
      }

      await collection.updateOne(
        {
          _id: new ObjectId(id),
          customerId,
        },
        { $set: updates }
      );

      const updatedAddress = await collection.findOne({
        _id: new ObjectId(id),
        customerId,
      });

      res.status(200).json({
        success: true,
        message: "Address updated successfully.",
        address: {
          ...updatedAddress,
          _id: updatedAddress._id.toString(),
        },
      });
    } catch (error) {
      console.error("Update Address Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update address.",
      });
    }
  }
);

// Delete a saved address
router.delete(
  "/addresses/:id",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid address ID.",
        });
      }

      const db = getDB();
      const collection = db.collection("savedAddresses");
      const customerId = req.user.id;

      const existingAddress = await collection.findOne({
        _id: new ObjectId(id),
        customerId,
      });

      if (!existingAddress) {
        return res.status(404).json({
          success: false,
          message: "Address not found.",
        });
      }

      await collection.deleteOne({
        _id: new ObjectId(id),
        customerId,
      });

      // Promote another address if the default was deleted
      if (existingAddress.isDefault) {
        const nextAddress = await collection.findOne(
          { customerId },
          { sort: { createdAt: -1 } }
        );

        if (nextAddress) {
          await collection.updateOne(
            { _id: nextAddress._id, customerId },
            { $set: { isDefault: true, updatedAt: new Date() } }
          );
        }
      }

      res.status(200).json({
        success: true,
        message: "Address deleted successfully.",
      });
    } catch (error) {
      console.error("Delete Address Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to delete address.",
      });
    }
  }
);

// Place a new order
router.post("/", verifyToken, verifyRole("customer"), async (req, res) => {
  try {
    const { itemId, deliveryDate, deliveryAddress, message } = req.body;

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

// Get achievements for the logged-in customer
router.get(
  "/achievements/my",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const db = getDB();
      const customerId = req.user.id;

      const orders = await db
        .collection("orders")
        .find({ customerId })
        .toArray();

      const reviewsCount = await db
        .collection("reviews")
        .countDocuments({ customerId });

      // Exclude cancelled and rejected orders
      const validOrders = orders.filter(
        (order) =>
          order.status !== "cancelled" &&
          order.status !== "rejected"
      );

      // Count different pizzas ordered
      const uniquePizzas = new Set(
        validOrders
          .filter((order) => order.itemId)
          .map((order) => order.itemId.toString())
      );

      // Get today's date in Bangladesh timezone
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Dhaka",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());

      // Count completed orders
      const completedOrders = orders.filter(
        (order) =>
          order.status === "accepted" &&
          order.deliveryDate < today
      ).length;

      res.status(200).json({
        success: true,
        achievements: {
          totalOrders: validOrders.length,
          differentPizzas: uniquePizzas.size,
          completedOrders,
          reviewsCount,
        },
      });
    } catch (error) {
      console.error("Fetch Achievements Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch achievements.",
      });
    }
  }
);

// Get orders received by the logged-in vendor
router.get(
  "/vendor",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const db = getDB();

      const orders = await db
        .collection("orders")
        .find({
          vendorId: req.user.id,
        })
        .sort({ createdAt: -1 })
        .toArray();

      // Attach customer information to each order
      const formattedOrders = await Promise.all(
        orders.map(async (order) => {
          let customer = null;

          if (ObjectId.isValid(order.customerId)) {
            customer = await db.collection("user").findOne({
              _id: new ObjectId(order.customerId),
            });
          }

          // Fallback in case the user ID is stored as a string
          if (!customer) {
            customer = await db.collection("user").findOne({
              _id: order.customerId,
            });
          }

          return {
            ...order,
            _id: order._id.toString(),
            itemId: order.itemId?.toString(),
            customer: customer
              ? {
                  name: customer.name || "",
                  email: customer.email || "",
                }
              : null,
          };
        })
      );

      res.status(200).json({
        success: true,
        totalOrders: formattedOrders.length,
        orders: formattedOrders,
      });
    } catch (error) {
      console.error("Fetch Vendor Orders Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch vendor orders.",
      });
    }
  }
);

// Accept a pending order
router.patch(
  "/:id/accept",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      const db = getDB();
      const ordersCollection = db.collection("orders");

      const result = await ordersCollection.updateOne(
        {
          _id: new ObjectId(id),
          vendorId: req.user.id,
          status: "pending",
        },
        {
          $set: {
            status: "accepted",
            acceptedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount !== 1) {
        const order = await ordersCollection.findOne({
          _id: new ObjectId(id),
          vendorId: req.user.id,
        });

        if (!order) {
          return res.status(404).json({
            success: false,
            message: "Order not found.",
          });
        }

        return res.status(409).json({
          success: false,
          message: "This order has already been processed.",
        });
      }

      // Send acceptance email
      try {
        const order = await ordersCollection.findOne({
          _id: new ObjectId(id),
        });

        let customer = null;

        if (ObjectId.isValid(order.customerId)) {
          customer = await db.collection("user").findOne({
            _id: new ObjectId(order.customerId),
          });
        }

        if (!customer) {
          customer = await db.collection("user").findOne({
            _id: order.customerId,
          });
        }

        if (customer?.email) {
          await sendEmail({
            to: customer.email,
            subject: "Your PizzaHub Order Has Been Accepted!",
            html: `
              <h2>Great news, ${customer.name || "Customer"}!</h2>
              <p>Your order has been accepted by the vendor.</p>
              <h3>Order Details</h3>
              <p><strong>Item:</strong> ${order.itemName}</p>
              <p><strong>Delivery Date:</strong> ${order.deliveryDate}</p>
              <p><strong>Delivery Address:</strong> ${order.deliveryAddress}</p>
              <p><strong>Status:</strong> Accepted</p>
              <p>Thank you for ordering with PizzaHub!</p>
            `,
          });
        } else {
          console.error("Customer email not found for order:", id);
        }
      } catch (emailError) {
        console.error("Acceptance Email Error:", emailError);
      }

      res.status(200).json({
        success: true,
        message: "Order accepted successfully.",
      });
    } catch (error) {
      console.error("Accept Order Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to accept order.",
      });
    }
  }
);

// Reject a pending order
router.patch(
  "/:id/reject",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid order ID.",
        });
      }

      const db = getDB();
      const ordersCollection = db.collection("orders");

      const result = await ordersCollection.updateOne(
        {
          _id: new ObjectId(id),
          vendorId: req.user.id,
          status: "pending",
        },
        {
          $set: {
            status: "rejected",
            rejectedAt: new Date(),
          },
        }
      );

      if (result.modifiedCount !== 1) {
        const order = await ordersCollection.findOne({
          _id: new ObjectId(id),
          vendorId: req.user.id,
        });

        if (!order) {
          return res.status(404).json({
            success: false,
            message: "Order not found.",
          });
        }

        return res.status(409).json({
          success: false,
          message: "This order has already been processed.",
        });
      }

      // Send rejection email
      try {
        const order = await ordersCollection.findOne({
          _id: new ObjectId(id),
        });

        let customer = null;

        if (ObjectId.isValid(order.customerId)) {
          customer = await db.collection("user").findOne({
            _id: new ObjectId(order.customerId),
          });
        }

        if (!customer) {
          customer = await db.collection("user").findOne({
            _id: order.customerId,
          });
        }

        if (customer?.email) {
          await sendEmail({
            to: customer.email,
            subject: "Update About Your PizzaHub Order",
            html: `
              <h2>Hello, ${customer.name || "Customer"}.</h2>
              <p>Unfortunately, your order could not be accepted by the vendor.</p>
              <h3>Order Details</h3>
              <p><strong>Item:</strong> ${order.itemName}</p>
              <p><strong>Delivery Date:</strong> ${order.deliveryDate}</p>
              <p><strong>Status:</strong> Rejected</p>
              <p>We apologize for the inconvenience. You can browse PizzaHub for other available items.</p>
            `,
          });
        } else {
          console.error("Customer email not found for order:", id);
        }
      } catch (emailError) {
        console.error("Rejection Email Error:", emailError);
      }

      res.status(200).json({
        success: true,
        message: "Order rejected successfully.",
      });
    } catch (error) {
      console.error("Reject Order Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to reject order.",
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
