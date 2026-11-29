import express from "express";
import { ObjectId } from "mongodb";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";

const router = express.Router();

// Get reviews and average rating for a menu item
router.get("/:itemId", async (req, res) => {
  try {
    const { itemId } = req.params;

    if (!ObjectId.isValid(itemId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    const db = getDB();
    const itemObjectId = new ObjectId(itemId);

    const reviews = await db
      .collection("reviews")
      .find({ itemId: itemObjectId })
      .sort({ createdAt: -1 })
      .toArray();

    const ratingResult = await db
      .collection("reviews")
      .aggregate([
        {
          $match: { itemId: itemObjectId },
        },
        {
          $group: {
            _id: null,
            averageRating: { $avg: "$rating" },
            totalReviews: { $sum: 1 },
          },
        },
      ])
      .toArray();

    res.status(200).json({
      success: true,
      averageRating: ratingResult[0]?.averageRating || 0,
      totalReviews: ratingResult[0]?.totalReviews || 0,
      reviews: reviews.map((review) => ({
        ...review,
        _id: review._id.toString(),
        itemId: review.itemId.toString(),
      })),
    });
  } catch (error) {
    console.error("Get Reviews Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve reviews.",
    });
  }
});

// Create a review
router.post(
  "/:itemId",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { itemId } = req.params;
      const { rating, comment } = req.body;

      if (!ObjectId.isValid(itemId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      const parsedRating = Number(rating);

      if (
        !Number.isInteger(parsedRating) ||
        parsedRating < 1 ||
        parsedRating > 5
      ) {
        return res.status(400).json({
          success: false,
          message: "Rating must be between 1 and 5.",
        });
      }

      if (
        typeof comment !== "string" ||
        !comment.trim() ||
        comment.trim().length > 1000
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a review between 1 and 1000 characters.",
        });
      }

      const db = getDB();
      const itemObjectId = new ObjectId(itemId);
      const customerId = req.user.id;

      const menuItem = await db.collection("menuItems").findOne({
        _id: itemObjectId,
        status: "approved",
      });

      if (!menuItem) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      // Get today's date in Bangladesh timezone
      const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Dhaka",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(new Date());

      // Customer must have an accepted order whose delivery date has passed
      const eligibleOrder = await db.collection("orders").findOne({
        itemId: itemObjectId,
        customerId,
        status: "accepted",
        deliveryDate: { $lt: today },
      });

      if (!eligibleOrder) {
        return res.status(403).json({
          success: false,
          message:
            "You can review this item after an accepted order's delivery date has passed.",
        });
      }

      // One review per customer per menu item
      const existingReview = await db.collection("reviews").findOne({
        itemId: itemObjectId,
        customerId,
      });

      if (existingReview) {
        return res.status(409).json({
          success: false,
          message: "You have already reviewed this item.",
        });
      }

      const newReview = {
        itemId: itemObjectId,
        customerId,
        rating: parsedRating,
        comment: comment.trim(),
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("reviews").insertOne(newReview);

      res.status(201).json({
        success: true,
        message: "Review submitted successfully.",
        review: {
          ...newReview,
          _id: result.insertedId.toString(),
          itemId: itemObjectId.toString(),
        },
      });
    } catch (error) {
      console.error("Create Review Error:", error);

      if (error.code === 11000) {
        return res.status(409).json({
          success: false,
          message: "You have already reviewed this menu item.",
        });
      }

      res.status(500).json({
        success: false,
        message: "Failed to submit review.",
      });
    }
  }
);

// Update your own review
router.patch(
  "/:reviewId",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { reviewId } = req.params;
      const { rating, comment } = req.body;

      if (!ObjectId.isValid(reviewId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid review ID.",
        });
      }

      const parsedRating = Number(rating);

      if (
        !Number.isInteger(parsedRating) ||
        parsedRating < 1 ||
        parsedRating > 5
      ) {
        return res.status(400).json({
          success: false,
          message: "Rating must be between 1 and 5.",
        });
      }

      if (
        typeof comment !== "string" ||
        !comment.trim() ||
        comment.trim().length > 1000
      ) {
        return res.status(400).json({
          success: false,
          message: "Please provide a review between 1 and 1000 characters.",
        });
      }

      const db = getDB();

      const result = await db.collection("reviews").updateOne(
        {
          _id: new ObjectId(reviewId),
          customerId: req.user.id,
        },
        {
          $set: {
            rating: parsedRating,
            comment: comment.trim(),
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Review not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: "Review updated successfully.",
      });
    } catch (error) {
      console.error("Update Review Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update review.",
      });
    }
  }
);

// Delete your own review
router.delete(
  "/:reviewId",
  verifyToken,
  verifyRole("customer"),
  async (req, res) => {
    try {
      const { reviewId } = req.params;

      if (!ObjectId.isValid(reviewId)) {
        return res.status(400).json({
          success: false,
          message: "Invalid review ID.",
        });
      }

      const db = getDB();

      const result = await db.collection("reviews").deleteOne({
        _id: new ObjectId(reviewId),
        customerId: req.user.id,
      });

      if (result.deletedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Review not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: "Review deleted successfully.",
      });
    } catch (error) {
      console.error("Delete Review Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to delete review.",
      });
    }
  }
);

export default router;