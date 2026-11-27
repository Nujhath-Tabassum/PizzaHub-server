import express from "express";
import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import { verifyToken } from "../middleware/verifyToken.js";

const router = express.Router();

const escapeRegex = (value) => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

// Get public menu items
router.get("/", async (req, res) => {
  try {
    const db = getDB();

    const {
      search,
      category,
      location,
      sort,
      page = "1",
      limit = "12",
    } = req.query;

    const currentPage = Math.max(1, Number(page) || 1);
    const itemsPerPage = Math.min(50, Math.max(1, Number(limit) || 12));

    const filter = {
      status: "approved",
      isAvailable: true,
    };

    // Search by item name
    if (search?.trim()) {
      filter.itemName = {
        $regex: escapeRegex(search.trim()),
        $options: "i",
      };
    }

    // Filter by category
    if (category?.trim()) {
      filter.category = category.trim();
    }

    // Filter by location
    if (location?.trim()) {
      filter.location = {
        $regex: escapeRegex(location.trim()),
        $options: "i",
      };
    }

    // Price sorting
    let sortOption = { createdAt: -1 };

    if (sort === "price-asc") {
      sortOption = { price: 1 };
    } else if (sort === "price-desc") {
      sortOption = { price: -1 };
    }

    const collection = db.collection("menuItems");

    const totalItems = await collection.countDocuments(filter);

    const items = await collection
      .find(filter)
      .sort(sortOption)
      .skip((currentPage - 1) * itemsPerPage)
      .limit(itemsPerPage)
      .toArray();

    res.status(200).json({
      success: true,
      totalItems,
      currentPage,
      totalPages: Math.ceil(totalItems / itemsPerPage),
      items: items.map((item) => ({
        ...item,
        _id: item._id.toString(),
        vendorId: item.vendorId?.toString(),
      })),
    });
  } catch (error) {
    console.error("Get Menu Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve menu items.",
    });
  }
});

router.get("/:id", verifyToken, async (req, res) => {
  try {
    const { id } = req.params;

    if (!ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid menu item ID.",
      });
    }

    const db = getDB();

    const item = await db.collection("menuItems").findOne({
      _id: new ObjectId(id),
      status: "approved",
      isAvailable: true,
    });

    if (!item) {
      return res.status(404).json({
        success: false,
        message: "Menu item not found.",
      });
    }

    res.status(200).json({
      success: true,
      item: {
        ...item,
        _id: item._id.toString(),
        vendorId: item.vendorId?.toString(),
      },
    });
  } catch (error) {
    console.error("Get Menu Item Error:", error);

    res.status(500).json({
      success: false,
      message: "Failed to retrieve menu item.",
    });
  }
});

export default router;