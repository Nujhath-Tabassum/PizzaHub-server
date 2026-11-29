import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";

const router = express.Router();

// Get customer's wishlist
router.get(
  "/",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const db = getDB();

      const wishlist = await db.collection("wishlists").findOne({
        customerId: req.user.id,
      });

      if (!wishlist || wishlist.itemIds.length === 0) {
        return res.status(200).json({
          success: true,
          items: [],
        });
      }

      const items = await db
        .collection("menuItems")
        .find({
          _id: { $in: wishlist.itemIds },
          status: "approved",
          isAvailable: true,
        })
        .toArray();

      res.status(200).json({
        success: true,
        items: items.map((item) => ({
          ...item,
          _id: item._id.toString(),
          vendorId: item.vendorId?.toString(),
        })),
      });
    } catch (error) {
      console.error("Get Wishlist Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to retrieve wishlist.",
      });
    }
  }
);

// Add an item to wishlist
router.post(
  "/:itemId",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { itemId } = req.params;

      if (!ObjectId.isValid(itemId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      const db = getDB();

      const item = await db.collection("menuItems").findOne({
        _id: new ObjectId(itemId),
        status: "approved",
        isAvailable: true,
      });

      if (!item) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found or unavailable.",
        });
      }

      await db.collection("wishlists").updateOne(
        { customerId: req.user.id },
        {
          $addToSet: {
            itemIds: new ObjectId(itemId),
          },
          $set: {
            updatedAt: new Date(),
          },
          $setOnInsert: {
            createdAt: new Date(),
          },
        },
        { upsert: true }
      );

      res.status(200).json({
        success: true,
        message: "Item added to wishlist.",
      });
    } catch (error) {
      console.error("Add Wishlist Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to add item to wishlist.",
      });
    }
  }
);

// Remove an item from wishlist
router.delete(
  "/:itemId",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { itemId } = req.params;

      if (!ObjectId.isValid(itemId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      const db = getDB();

      await db.collection("wishlists").updateOne(
        { customerId: req.user.id },
        {
          $pull: {
            itemIds: new ObjectId(itemId),
          },
          $set: {
            updatedAt: new Date(),
          },
        }
      );

      res.status(200).json({
        success: true,
        message: "Item removed from wishlist.",
      });
    } catch (error) {
      console.error("Remove Wishlist Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to remove item from wishlist.",
      });
    }
  }
);

export default router;