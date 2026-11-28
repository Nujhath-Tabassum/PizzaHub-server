import express from "express";
import { getDB } from "../config/db.js";
import { ObjectId } from "mongodb";
import { verifyToken } from "../middleware/verifyToken.js";
import { verifyRole } from "../middleware/verifyRole.js";
import multer from "multer";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 5,
  },
  fileFilter: (req, file, callback) => {
    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];

    if (!allowedTypes.includes(file.mimetype)) {
      return callback(new Error("Only JPG, PNG, and WEBP images are allowed."));
    }

    callback(null, true);
  },
});

const escapeRegex = (value) => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};

const allowedCategories = [
  "Classic Pizzas",
  "Vegetarian",
  "Meat Lovers",
  "Specialty Pizzas",
  "Sides & Appetizers",
  "Drinks & Desserts",
];

// Validate menu item information
const validateMenuItem = (data) => {
  const {
    itemName,
    category,
    description,
    price,
    location,
    images,
  } = data;

  if (
    typeof itemName !== "string" ||
    !itemName.trim() ||
    typeof description !== "string" ||
    !description.trim() ||
    typeof location !== "string" ||
    !location.trim() ||
    !category ||
    !Array.isArray(images) ||
    images.length === 0 ||
    !images.every(
      (image) =>
        typeof image === "string" &&
        /^https?:\/\/.+/i.test(image)
    )
  ) {
    return "Please provide all required menu item information and images.";
  }

  if (!allowedCategories.includes(category)) {
    return "Invalid menu category.";
  }

  const parsedPrice = Number(price);

  if (!Number.isFinite(parsedPrice) || parsedPrice <= 0) {
    return "Please provide a valid price.";
  }

  return null;
};

// Find vendor account
const getVendor = async (db, userId) => {
  const users = db.collection("user");

  if (ObjectId.isValid(userId)) {
    const vendor = await users.findOne({
      _id: new ObjectId(userId),
    });

    if (vendor) return vendor;
  }

  return users.findOne({ _id: userId });
};

// Upload menu item images to ImgBB
router.post(
  "/upload",
  verifyToken,
  verifyRole("vendor"),
  upload.array("images", 5),
  async (req, res) => {
    try {
      if (!req.files || req.files.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Please select at least one image.",
        });
      }

      const apiKey = process.env.IMGBB_API_KEY;

      if (!apiKey) {
        return res.status(500).json({
          success: false,
          message: "Image upload configuration is missing.",
        });
      }

      const imageUrls = [];

      for (const file of req.files) {
        const formData = new FormData();

        formData.append("image", file.buffer.toString("base64"));

        const response = await fetch(
          `https://api.imgbb.com/1/upload?key=${apiKey}`,
          {
            method: "POST",
            body: formData,
          }
        );

        const result = await response.json();

        if (!response.ok || !result.success) {
          throw new Error("ImgBB image upload failed.");
        }

        imageUrls.push(result.data.url);
      }

      res.status(200).json({
        success: true,
        message: "Images uploaded successfully.",
        images: imageUrls,
      });
    } catch (error) {
      console.error("Image Upload Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to upload images.",
      });
    }
  }
);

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

    if (search?.trim()) {
      filter.itemName = {
        $regex: escapeRegex(search.trim()),
        $options: "i",
      };
    }

    if (category?.trim()) {
      filter.category = category.trim();
    }

    if (location?.trim()) {
      filter.location = {
        $regex: escapeRegex(location.trim()),
        $options: "i",
      };
    }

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

// Get vendor's own menu items
// Keep this route before /:id
router.get(
  "/vendor",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const db = getDB();

      const items = await db
        .collection("menuItems")
        .find({ vendorId: req.user.id })
        .sort({ createdAt: -1 })
        .toArray();

      res.status(200).json({
        success: true,
        totalItems: items.length,
        items: items.map((item) => ({
          ...item,
          _id: item._id.toString(),
          vendorId: item.vendorId?.toString(),
        })),
      });
    } catch (error) {
      console.error("Get Vendor Items Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to retrieve your menu items.",
      });
    }
  }
);

// Create a new menu item
router.post(
  "/",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const db = getDB();

      const validationError = validateMenuItem(req.body);

      if (validationError) {
        return res.status(400).json({
          success: false,
          message: validationError,
        });
      }

      const vendor = await getVendor(db, req.user.id);

      if (!vendor) {
        return res.status(404).json({
          success: false,
          message: "Vendor account not found.",
        });
      }

      // Free plan allows a maximum of 3 available items
      if (vendor.subscriptionPlan !== "premium") {
        const activeItems = await db.collection("menuItems").countDocuments({
          vendorId: req.user.id,
          isAvailable: true,
        });

        if (activeItems >= 3) {
          return res.status(403).json({
            success: false,
            message:
              "Your free plan allows a maximum of 3 active menu items. Upgrade to Premium for unlimited items.",
          });
        }
      }

      const {
        itemName,
        category,
        description,
        price,
        location,
        images,
      } = req.body;

      const newItem = {
        vendorId: req.user.id,
        itemName: itemName.trim(),
        category,
        description: description.trim(),
        price: Number(price),
        location: location.trim(),
        images,
        status: "pending",
        isAvailable: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      const result = await db.collection("menuItems").insertOne(newItem);

      res.status(201).json({
        success: true,
        message: "Menu item submitted for admin approval.",
        item: {
          ...newItem,
          _id: result.insertedId.toString(),
        },
      });
    } catch (error) {
      console.error("Create Menu Item Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to create menu item.",
      });
    }
  }
);

// Update a menu item
router.patch(
  "/vendor/:id",
  verifyToken,
  verifyRole("vendor"),
  async (req, res) => {
    try {
      const { id } = req.params;

      if (!ObjectId.isValid(id)) {
        return res.status(400).json({
          success: false,
          message: "Invalid menu item ID.",
        });
      }

      const validationError = validateMenuItem(req.body);

      if (validationError) {
        return res.status(400).json({
          success: false,
          message: validationError,
        });
      }

      const db = getDB();
      const collection = db.collection("menuItems");

      const existingItem = await collection.findOne({
        _id: new ObjectId(id),
        vendorId: req.user.id,
      });

      if (!existingItem) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      const {
        itemName,
        category,
        description,
        price,
        location,
        images,
      } = req.body;

      await collection.updateOne(
        {
          _id: new ObjectId(id),
          vendorId: req.user.id,
        },
        {
          $set: {
            itemName: itemName.trim(),
            category,
            description: description.trim(),
            price: Number(price),
            location: location.trim(),
            images,
            status: "pending",
            updatedAt: new Date(),
          },
        }
      );

      res.status(200).json({
        success: true,
        message: "Menu item updated and submitted for admin approval again.",
      });
    } catch (error) {
      console.error("Update Menu Item Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update menu item.",
      });
    }
  }
);

// Toggle menu item availability
router.patch(
  "/vendor/:id/availability",
  verifyToken,
  verifyRole("vendor"),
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

      const item = await collection.findOne({
        _id: new ObjectId(id),
        vendorId: req.user.id,
      });

      if (!item) {
        return res.status(404).json({
          success: false,
          message: "Menu item not found.",
        });
      }

      if (isAvailable) {
        const vendor = await getVendor(db, req.user.id);

        if (!vendor) {
          return res.status(404).json({
            success: false,
            message: "Vendor account not found.",
          });
        }

        if (vendor.subscriptionPlan !== "premium") {
          const activeItems = await collection.countDocuments({
            vendorId: req.user.id,
            isAvailable: true,
            _id: { $ne: new ObjectId(id) },
          });

          if (activeItems >= 3) {
            return res.status(403).json({
              success: false,
              message:
                "Your free plan allows a maximum of 3 active menu items.",
            });
          }
        }
      }

      await collection.updateOne(
        {
          _id: new ObjectId(id),
          vendorId: req.user.id,
        },
        {
          $set: {
            isAvailable,
            updatedAt: new Date(),
          },
        }
      );

      res.status(200).json({
        success: true,
        message: `Menu item ${isAvailable ? "activated" : "deactivated"} successfully.`,
      });
    } catch (error) {
      console.error("Update Availability Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to update menu item availability.",
      });
    }
  }
);

// Delete a menu item
router.delete(
  "/vendor/:id",
  verifyToken,
  verifyRole("vendor"),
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
        vendorId: req.user.id,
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
      console.error("Delete Menu Item Error:", error);

      res.status(500).json({
        success: false,
        message: "Failed to delete menu item.",
      });
    }
  }
);

// Get a single public menu item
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