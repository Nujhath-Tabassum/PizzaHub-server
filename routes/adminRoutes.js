import express from "express";
import { getDB } from "../config/db.js";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";
import { ObjectId } from "mongodb";
const router = express.Router();

// Admin Dashboard Statistics
router.get(
  "/dashboard",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();

      const users = db.collection("user");
      const menuItems = db.collection("menuItems");
      const orders = db.collection("orders");
      const transactions = db.collection("transactions");

      const [
        totalUsers,
        totalCustomers,
        totalVendors,
        totalMenuItems,
        pendingMenuItems,
        approvedMenuItems,
        totalOrders,
        pendingOrders,
        acceptedOrders,
        rejectedOrders,
        totalTransactions,
        paidTransactions,
        failedTransactions,
        revenueResult,
        recentOrders,
        recentTransactions,
      ] = await Promise.all([
        users.countDocuments(),
        users.countDocuments({ role: "customer" }),
        users.countDocuments({ role: "vendor" }),

        menuItems.countDocuments(),
        menuItems.countDocuments({ status: "pending" }),
        menuItems.countDocuments({ status: "approved" }),

        orders.countDocuments(),
        orders.countDocuments({ status: "pending" }),
        orders.countDocuments({ status: "accepted" }),
        orders.countDocuments({ status: "rejected" }),

        transactions.countDocuments(),
        transactions.countDocuments({ status: "paid" }),
        transactions.countDocuments({ status: "failed" }),

        transactions
          .aggregate([
            { $match: { status: "paid" } },
            {
              $group: {
                _id: "$currency",
                totalRevenue: { $sum: "$amount" },
              },
            },
          ])
          .toArray(),

        orders
          .find()
          .sort({ createdAt: -1 })
          .limit(5)
          .toArray(),

        transactions
          .find()
          .sort({ createdAt: -1 })
          .limit(5)
          .toArray(),
      ]);

      const revenueByCurrency = Object.fromEntries(
        revenueResult.map((item) => [
          (item._id || "unknown").toUpperCase(),
          item.totalRevenue,
        ])
      );

      const totalRevenue = revenueResult.reduce(
        (total, item) => total + item.totalRevenue,
        0
      );

      res.status(200).json({
        success: true,
        stats: {
          totalUsers,
          totalCustomers,
          totalVendors,
          totalMenuItems,
          pendingMenuItems,
          approvedMenuItems,
          totalOrders,
          pendingOrders,
          acceptedOrders,
          rejectedOrders,
          totalTransactions,
          paidTransactions,
          failedTransactions,
          totalRevenue,
          revenueByCurrency,
        },
        recentOrders,
        recentTransactions,
      });
    } catch (error) {
      console.error("Admin Dashboard Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to load admin dashboard.",
      });
    }
  }
);

// Get All Users
router.get(
  "/users",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();

      const users = await db
        .collection("user")
        .find(
          {},
          {
            projection: {
              name: 1,
              email: 1,
              role: 1,
              image: 1,
              createdAt: 1,
              isBlocked: 1,
              subscriptionPlan: 1,
            },
          }
        )
        .sort({ createdAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        users,
      });
    } catch (error) {
      console.error("Admin Users Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch users.",
      });
    }
  }
);

// Get All Menu Items
router.get(
  "/menu-items",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();

      const items = await db
        .collection("menuItems")
        .find({})
        .sort({ createdAt: -1 })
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
      console.error("Admin Menu Items Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch menu items.",
      });
    }
  }
);

// Approve or Reject a Menu Item
router.patch(
  "/menu-items/:id/status",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { status } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      if (!["approved", "rejected"].includes(status)) {
        return res.status(400).json({
          success: false,
          message: "Status must be approved or rejected.",
        });
      }

      const db = getDB();
      const collection = db.collection("menuItems");

      const result = await collection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            status,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: `Menu item ${status} successfully.`,
      });
    } catch (error) {
      console.error("Admin Menu Status Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update menu item status.",
      });
    }
  }
);

// Toggle Menu Item Availability
router.patch(
  "/menu-items/:id/availability",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { isAvailable } = req.body;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      if (typeof isAvailable !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "Availability must be true or false.",
        });
      }

      const db = getDB();
      const collection = db.collection("menuItems");

      const result = await collection.updateOne(
        { _id: new ObjectId(id) },
        {
          $set: {
            isAvailable,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: `Menu item ${isAvailable ? "activated" : "deactivated"} successfully.`,
      });
    } catch (error) {
      console.error("Admin Menu Availability Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update menu item availability.",
      });
    }
  }
);

// Delete a Menu Item
router.delete(
  "/menu-items/:id",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      const db = getDB();

      const result = await db.collection("menuItems").deleteOne({
        _id: new ObjectId(id),
      });

      if (result.deletedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: "Menu item deleted successfully.",
      });
    } catch (error) {
      console.error("Admin Delete Menu Item Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to delete menu item.",
      });
    }
  }
);

// Get All Transactions
router.get(
  "/transactions",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const db = getDB();

      const transactions = await db
        .collection("transactions")
        .find({})
        .sort({ createdAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        transactions: transactions.map((transaction) => ({
          ...transaction,
          _id: transaction._id.toString(),
          vendorId: transaction.vendorId?.toString(),
        })),
      });
    } catch (error) {
      console.error("Admin Transactions Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to fetch transactions.",
      });
    }
  }
);

// Block or Unblock a User
router.patch(
  "/users/:id/block",
  verifyToken,
  verifyRole("admin"),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { isBlocked } = req.body;

      if (typeof isBlocked !== "boolean") {
        return res.status(400).json({
          success: false,
          message: "isBlocked must be true or false.",
        });
      }

      const idConditions = [{ _id: id }];

      if (ObjectId.isValid(id)) {
        idConditions.push({ _id: new ObjectId(id) });
      }

      const db = getDB();

      const result = await db.collection("user").updateOne(
        {
          $or: idConditions,
          role: { $in: ["customer", "vendor"] },
        },
        {
          $set: {
            isBlocked,
            updatedAt: new Date(),
          },
        }
      );

      if (result.matchedCount === 0) {
        return res.status(404).json({
          success: false,
          message: "Customer or vendor not found.",
        });
      }

      res.status(200).json({
        success: true,
        message: isBlocked
          ? "User blocked successfully."
          : "User unblocked successfully.",
      });
    } catch (error) {
      console.error("Admin Block User Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update user status.",
      });
    }
  }
);

export default router;