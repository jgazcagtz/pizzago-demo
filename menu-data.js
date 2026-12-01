/* ============================================================
   PizzaGo! — Catálogo del menú (datos semilla)
   ------------------------------------------------------------
   Este archivo es la BASE del menú. El panel de administración
   puede sincronizarlo a Firestore (colección `menu`) y editar en
   vivo; la tienda lee Firestore primero y usa estos datos como
   respaldo si no hay conexión o la colección está vacía.

   Para agregar productos solo edita este archivo o usa el panel.

   Campos del producto:
     id            número único (doc id en Firestore)
     cat           id de categoría (ver MENU_CATEGORIES)
     name / nameEn / namePt   nombre en español / inglés / portugués
     desc / descEn / descPt   descripción corta
     image         URL de foto (opcional; si falta o falla se
                   dibuja el icono de la marca sobre un degradado)
     badge         "popular" | "nuevo" | "oferta" | "picante" | "veggie" | null
     rating        4.0 – 5.0
     reviews       número de reseñas (demo)
     kcal / mins   info nutrimental / tiempo de preparación (demo)
     price         precio base MXN (opcional si hay tamaños)
     strikePrice   precio tachado (opcional, para ofertas)
     sizes         [{ name, nameEn, namePt, price }] grupo "Tamaño"
     groups        grupos extra de opciones:
                    { name, nameEn, namePt, type: "radio"|"check", required,
                      perUnit?: precio unitario para type:"check",
                      choices: [{ label, labelEn?, labelPt?, price }] }
   ============================================================ */

const WM = f => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(f)}?width=800`;

const PIZZA_SIZES = [
  { name: "Chica 25cm", nameEn: "Small 25cm", namePt: "Pequena 25cm", price: 159 },
  { name: "Mediana 30cm", nameEn: "Medium 30cm", namePt: "Média 30cm", price: 199 },
  { name: "Grande 40cm", nameEn: "Large 40cm", namePt: "Grande 40cm", price: 239 }
];

const PIZZA_MASS = {
  name: "Masa", nameEn: "Dough", namePt: "Massa", type: "radio", required: true,
  choices: [
    { label: "Tradicional", labelEn: "Classic", labelPt: "Tradicional", price: 0 },
    { label: "Orilla de queso", labelEn: "Cheese-stuffed crust", labelPt: "Borda recheada com queijo", price: 49 },
    { label: "Delgada", labelEn: "Thin crust", labelPt: "Fina", price: 0 }
  ]
};

const EXTRA_TOPPINGS = {
  name: "Extras", nameEn: "Extra toppings", namePt: "Adicionais", type: "check", required: false,
  choices: [
    { label: "Queso extra", labelEn: "Extra cheese", labelPt: "Queijo extra", price: 25 },
    { label: "Pepperoni extra", labelEn: "Extra pepperoni", labelPt: "Pepperoni extra", price: 25 },
    { label: "Bacon", labelEn: "Bacon", labelPt: "Bacon", price: 20 },
    { label: "Champiñones", labelEn: "Mushrooms", labelPt: "Cogumelos", price: 15 },
    { label: "Jalapeños", labelEn: "Jalapeños", labelPt: "Jalapeños", price: 12 },
    { label: "Aceitunas", labelEn: "Olives", labelPt: "Azeitonas", price: 12 }
  ]
};

/* ---------- Categorías (icon = id en icons.js) ---------- */
const MENU_CATEGORIES = [
  { id: "combos",   icon: "flame",    name: "Combos",          nameEn: "Deals",       namePt: "Combos" },
  { id: "pizzas",   icon: "pizza",    name: "Pizzas",          nameEn: "Pizzas",      namePt: "Pizzas" },
  { id: "premium",  icon: "star",     name: "Premium",         nameEn: "Premium",     namePt: "Premium" },
  { id: "sides",    icon: "bread",    name: "Acompañamientos", nameEn: "Sides",       namePt: "Acompanhamentos" },
  { id: "drinks",   icon: "cup",      name: "Bebidas",         nameEn: "Drinks",      namePt: "Bebidas" },
  { id: "desserts", icon: "icecream", name: "Postres",         nameEn: "Desserts",    namePt: "Sobremesas" }
];

/* ---------- Productos ---------- */
const MENU_ITEMS = [
  /* ============ PIZZAS CLÁSICAS ============ */
  {
    id: 1, cat: "pizzas", badge: "popular", rating: 4.9, reviews: 2314, kcal: 850, mins: 15,
    name: "Pepperoni Clásica", nameEn: "Classic Pepperoni", namePt: "Pepperoni Clássica",
    desc: "Pepperoni artesanal, salsa de tomate de la casa y doble queso mozzarella fundido.",
    descEn: "Artisan pepperoni, house tomato sauce and double melted mozzarella.",
    descPt: "Pepperoni artesanal, molho de tomate da casa e dupla mussarela derretida.",
    image: WM("Pepperoni_pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 2, cat: "pizzas", rating: 4.7, reviews: 1876, kcal: 790, mins: 15,
    name: "Hawaiana", nameEn: "Hawaiian", namePt: "Havaiana",
    desc: "Jamón dulce, piña asada, salsa de tomate y un toque de miel sobre mozzarella.",
    descEn: "Sweet ham, roasted pineapple, tomato sauce and a drizzle of honey over mozzarella.",
    descPt: "Presunto doce, abacaxi assado, molho de tomate e um toque de mel sobre mussarela.",
    image: WM("Hawaiian_pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS]
  },
  {
    id: 3, cat: "pizzas", badge: "veggie", rating: 4.8, reviews: 1544, kcal: 720, mins: 12,
    name: "Margarita", nameEn: "Margherita", namePt: "Margherita",
    desc: "La original napolitana: tomate San Marzano, mozzarella fresca y albahaca.",
    descEn: "The Neapolitan original: San Marzano tomato, fresh mozzarella and basil.",
    descPt: "A napolitana original: tomate San Marzano, mussarela fresca e manjericão.",
    image: WM("Margherita_pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 4, cat: "pizzas", rating: 4.6, reviews: 1290, kcal: 910, mins: 15,
    name: "Doble Queso", nameEn: "Double Cheese", namePt: "Queijo Duplo",
    desc: "Mozzarella, cheddar madurado, parmesano y salsa de tomate con orégano fresco.",
    descEn: "Mozzarella, aged cheddar, parmesan and tomato sauce with fresh oregano.",
    descPt: "Mussarela, cheddar maturado, parmesão e molho de tomate com orégano fresco.",
    image: WM("Detroit-style_pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS]
  },
  {
    id: 5, cat: "pizzas", badge: "picante", rating: 4.8, reviews: 1690, kcal: 880, mins: 15,
    name: "Mexicana", nameEn: "Mexican", namePt: "Mexicana",
    desc: "Chorizo, jalapeño asado, cebolla morada, cilantro y queso Oaxaca. Con todo el sabor.",
    descEn: "Chorizo, roasted jalapeño, red onion, cilantro and Oaxaca cheese. Full of flavor.",
    descPt: "Chorizo, jalapeño assado, cebola roxa, coentro e queijo Oaxaca. Sabor completo.",
    image: WM("Sausage, mushroom, onion, jalapeno pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 6, cat: "pizzas", badge: "veggie", rating: 4.5, reviews: 845, kcal: 640, mins: 12,
    name: "Vegetariana", nameEn: "Veggie", namePt: "Vegetariana",
    desc: "Champiñones, pimiento, cebolla, aceitunas negras, elote y jitomate sobre albahaca.",
    descEn: "Mushrooms, peppers, onion, black olives, corn and tomato over a basil base.",
    descPt: "Cogumelos, pimentão, cebola, azeitonas pretas, milho e tomate sobre manjericão.",
    image: WM("Vegetarian_pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 7, cat: "pizzas", rating: 4.7, reviews: 1120, kcal: 890, mins: 15,
    name: "Cuatro Quesos", nameEn: "Four Cheeses", namePt: "Quatro Queijos",
    desc: "Mozzarella, gorgonzola, parmesano y provolone con un toque de miel de trufa.",
    descEn: "Mozzarella, gorgonzola, parmesan and provolone with truffle honey.",
    descPt: "Mussarela, gorgonzola, parmesão e provolone com um toque de mel de trufa.",
    image: WM("Four_cheese_pizza.jpg"),
    sizes: PIZZA_SIZES, groups: [PIZZA_MASS]
  },

  /* ============ PIZZAS PREMIUM ============ */
  {
    id: 10, cat: "premium", badge: "popular", rating: 4.9, reviews: 2011, kcal: 940, mins: 18,
    name: "BBQ Chicken", nameEn: "BBQ Chicken", namePt: "Frango BBQ",
    desc: "Pollo a la parrilla, salsa BBQ ahumada, cebolla morada, tocino y queso ahumado.",
    descEn: "Grilled chicken, smoky BBQ sauce, red onion, bacon and smoked cheese.",
    descPt: "Frango grelhado, molho BBQ defumado, cebola roxa, bacon e queijo defumado.",
    image: WM("B.B.Q. Chicken Pizza (26679384893).jpg"),
    sizes: PIZZA_SIZES.map(s => ({ ...s, price: s.price + 30 })),
    groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 11, cat: "premium", rating: 4.8, reviews: 1432, kcal: 1050, mins: 18,
    name: "Carnes Suprema", nameEn: "Meat Supreme", namePt: "Carnes Suprema",
    desc: "Pepperoni, salchicha italiana, jamón, tocino y carne molida sazonada. Para valientes.",
    descEn: "Pepperoni, Italian sausage, ham, bacon and seasoned beef. Not for the faint.",
    descPt: "Pepperoni, linguiça italiana, presunto, bacon e carne moída temperada. Para corajosos.",
    image: WM("Meat lover's pizza (16803723523).jpg"),
    sizes: PIZZA_SIZES.map(s => ({ ...s, price: s.price + 30 })),
    groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 12, cat: "premium", badge: "picante", rating: 4.7, reviews: 987, kcal: 900, mins: 18,
    name: "Diavola", nameEn: "Diavola", namePt: "Diavola",
    desc: "Salame picante, chile de árbol, miel y queso provolone. Pica en serio.",
    descEn: "Spicy salami, árbol chili, honey and provolone. Seriously hot.",
    descPt: "Salame picante, pimenta de árvore, mel e queijo provolone. Picante de verdade.",
    image: WM("Spicy Salami Pizza (696731986).jpg"),
    sizes: PIZZA_SIZES.map(s => ({ ...s, price: s.price + 30 })),
    groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 13, cat: "premium", badge: "nuevo", rating: 4.8, reviews: 432, kcal: 870, mins: 18,
    name: "Capricciosa", nameEn: "Capricciosa", namePt: "Capricciosa",
    desc: "Jamón serrano, champiñones frescos, alcachofas y aceitunas Kalamata al estilo romano.",
    descEn: "Serrano ham, fresh mushrooms, artichokes and Kalamata olives, Roman style.",
    descPt: "Presunto serrano, cogumelos frescos, alcachofras e azeitonas Kalamata ao estilo romano.",
    image: WM("Pizza_capricciosa.jpg"),
    sizes: PIZZA_SIZES.map(s => ({ ...s, price: s.price + 30 })),
    groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },
  {
    id: 14, cat: "premium", badge: "nuevo", rating: 4.9, reviews: 388, kcal: 920, mins: 18,
    name: "Quattro Stagioni", nameEn: "Quattro Stagioni", namePt: "Quattro Stagioni",
    desc: "Cuatro estaciones en una pizza: prosciutto, champiñones, alcachofa y aceitunas.",
    descEn: "Four seasons in one pie: prosciutto, mushrooms, artichoke and olives.",
    descPt: "Quatro estações em uma pizza: presunto, cogumelos, alcachofra e azeitonas.",
    image: WM("Pizza_quattro_stagioni.jpg"),
    sizes: PIZZA_SIZES.map(s => ({ ...s, price: s.price + 30 })),
    groups: [PIZZA_MASS, EXTRA_TOPPINGS]
  },

  /* ============ COMBOS ============ */
  {
    id: 20, cat: "combos", badge: "popular", rating: 4.8, reviews: 950, kcal: 1150, mins: 15,
    name: "Combo Individual", nameEn: "Solo Combo", namePt: "Combo Individual",
    desc: "Pizza chica de 1 ingrediente + refresco 600 ml. El almuerzo perfecto.",
    descEn: "Small 1-topping pizza + 600 ml soda. The perfect lunch.",
    descPt: "Pizza pequena de 1 ingrediente + refrigerante 600 ml. O almoço perfeito.",
    grad: ["#FF9A3D", "#FF6B35"], price: 199,
    groups: [{
      name: "Refresco", nameEn: "Soda", namePt: "Refrigerante", type: "radio", required: true,
      choices: [
        { label: "Coca-Cola", labelEn: "Coca-Cola", labelPt: "Coca-Cola", price: 0 },
        { label: "Sprite", labelEn: "Sprite", labelPt: "Sprite", price: 0 },
        { label: "Agua mineral", labelEn: "Sparkling water", labelPt: "Água com gás", price: 0 }
      ]
    }]
  },
  {
    id: 21, cat: "combos", rating: 4.7, reviews: 640, kcal: 2100, mins: 20,
    name: "Combo Pareja", nameEn: "Date Night Combo", namePt: "Combo Casal",
    desc: "Pizza mediana de 2 ingredientes + pan de ajo + 2 refrescos 600 ml.",
    descEn: "Medium 2-topping pizza + garlic bread + 2 sodas.",
    descPt: "Pizza média de 2 ingredientes + pão de alho + 2 refrigerantes 600 ml.",
    grad: ["#FF6B9A", "#FF6B35"], price: 359,
    groups: [{
      name: "Refrescos", nameEn: "Sodas", namePt: "Refrigerantes", type: "radio", required: true,
      choices: [
        { label: "2 × Coca-Cola", labelEn: "2 × Coca-Cola", labelPt: "2 × Coca-Cola", price: 0 },
        { label: "2 × Sprite", labelEn: "2 × Sprite", labelPt: "2 × Sprite", price: 0 },
        { label: "Coca-Cola + agua", labelEn: "Coke + water", labelPt: "Coca-Cola + água", price: 0 }
      ]
    }]
  },
  {
    id: 22, cat: "combos", badge: "oferta", rating: 4.9, reviews: 1204, kcal: 3800, mins: 25,
    name: "Combo Familiar", nameEn: "Family Combo", namePt: "Combo Família",
    desc: "Pizza grande 3 ingredientes + alitas BBQ + pan de ajo + 3 refrescos. −15% hoy.",
    descEn: "Large 3-topping pizza + BBQ wings + garlic bread + 3 sodas. −15% today.",
    descPt: "Pizza grande 3 ingredientes + asas BBQ + pão de alho + 3 refrigerantes. −15% hoje.",
    grad: ["#7BC96F", "#2E9E4F"], price: 549, strikePrice: 649,
    groups: [{
      name: "Alitas", nameEn: "Wings", namePt: "Asas", type: "radio", required: true,
      choices: [
        { label: "BBQ", labelEn: "BBQ", labelPt: "BBQ", price: 0 },
        { label: "Buffalo", labelEn: "Buffalo", labelPt: "Buffalo", price: 0 }
      ]
    }]
  },
  {
    id: 23, cat: "combos", badge: "oferta", rating: 4.8, reviews: 810, kcal: 3000, mins: 25,
    name: "2×1 en Pizzas Grandes", nameEn: "2×1 Large Pizzas", namePt: "2×1 em Pizzas Grandes",
    desc: "Dos pizzas grandes de hasta 3 ingredientes cada una. Solo martes y jueves.",
    descEn: "Two large pizzas, up to 3 toppings each. Tuesdays & Thursdays only.",
    descPt: "Duas pizzas grandes com até 3 ingredientes cada. Só terças e quintas.",
    grad: ["#7C5CFF", "#B15CFF"], price: 478, strikePrice: 558
  },

  /* ============ ACOMPAÑAMIENTOS ============ */
  {
    id: 30, cat: "sides", badge: "popular", rating: 4.8, reviews: 730, kcal: 320, mins: 10,
    name: "Pan de Ajo", nameEn: "Garlic Bread", namePt: "Pão de Alho",
    desc: "Pan artesanal con mantequilla de ajo y perejil, horneado crispy. 8 rebanadas.",
    descEn: "Artisan bread with garlic butter and parsley, baked crispy. 8 slices.",
    descPt: "Pão artesanal com manteiga de alho e salsinha, assado crocante. 8 fatias.",
    image: WM("Garlic_bread.jpg"), price: 79
  },
  {
    id: 31, cat: "sides", rating: 4.7, reviews: 512, kcal: 410, mins: 10,
    name: "Cheesy Sticks", nameEn: "Cheesy Sticks", namePt: "Cheesy Sticks",
    desc: "Palitos rellenos de mozzarella y cheddar con dip marinara. 10 piezas.",
    descEn: "Sticks filled with mozzarella and cheddar, marinara dip. 10 pcs.",
    descPt: "Palitos recheados de mussarela e cheddar com molho marinara. 10 unidades.",
    image: WM("Mozzarella_sticks.jpg"), price: 99
  },
  {
    id: 32, cat: "sides", rating: 4.6, reviews: 460, kcal: 560, mins: 14,
    name: "Alitas BBQ (8 pzs)", nameEn: "BBQ Wings (8 pcs)", namePt: "Asas BBQ (8 un)",
    desc: "Alitas jugosas glaseadas con BBQ ahumada y ajonjolí tostado.",
    descEn: "Juicy wings glazed with smoky BBQ and toasted sesame.",
    descPt: "Asas suculentas com glaceado de BBQ defumado e gergelim torrado.",
    image: WM("Chicken_wings.jpg"), price: 139
  },
  {
    id: 33, cat: "sides", badge: "picante", rating: 4.8, reviews: 588, kcal: 540, mins: 14,
    name: "Alitas Buffalo (8 pzs)", nameEn: "Buffalo Wings (8 pcs)", namePt: "Asas Buffalo (8 un)",
    desc: "Alitas con salsa Buffalo clásica, crema de queso azul y apio. Pican rico.",
    descEn: "Classic Buffalo sauce wings, blue cheese dip and celery. Nicely hot.",
    descPt: "Asas com molho Buffalo clássico, creme de queijo azul e aipo. Picante na medida.",
    image: WM("Buffalo_wings.jpg"), price: 139
  },
  {
    id: 34, cat: "sides", badge: "nuevo", rating: 4.6, reviews: 233, kcal: 480, mins: 10,
    name: "Papas Rústicas", nameEn: "Rustic Fries", namePt: "Batatas Rústicas",
    desc: "Papas con piel, romero, parmesano y dip de chipotle artesanal.",
    descEn: "Skin-on fries with rosemary, parmesan and artisan chipotle dip.",
    descPt: "Batatas com casca, alecrim, parmesão e molho de chipotle artesanal.",
    image: WM("French_fries.jpg"), price: 89
  },
  {
    id: 35, cat: "sides", rating: 4.5, reviews: 150, kcal: 90, mins: 2,
    name: "Dip Extra", nameEn: "Extra Dip", namePt: "Molho Extra",
    desc: "Elige tu dip favorito: marinara, ranch, chipotle o queso fundido.",
    descEn: "Pick your favorite dip: marinara, ranch, chipotle or melted cheese.",
    descPt: "Escolha seu molho favorito: marinara, ranch, chipotle ou queijo derretido.",
    image: WM("Ranch_dressing.jpg"), price: 19,
    groups: [{
      name: "Sabor", nameEn: "Flavor", namePt: "Sabor", type: "radio", required: true,
      choices: [
        { label: "Marinara", labelEn: "Marinara", labelPt: "Marinara", price: 0 },
        { label: "Ranch", labelEn: "Ranch", labelPt: "Ranch", price: 0 },
        { label: "Chipotle", labelEn: "Chipotle", labelPt: "Chipotle", price: 0 },
        { label: "Queso fundido", labelEn: "Cheese", labelPt: "Queijo derretido", price: 10 }
      ]
    }]
  },

  /* ============ BEBIDAS ============ */
  {
    id: 40, cat: "drinks", rating: 4.9, reviews: 1890, kcal: 250, mins: 2,
    name: "Coca-Cola 600 ml", nameEn: "Coca-Cola 600 ml", namePt: "Coca-Cola 600 ml",
    desc: "Bien fría, recién salida del hielo.",
    descEn: "Ice cold, straight from the cooler.",
    descPt: "Bem gelada, recém-saída do gelo.",
    image: WM("Coca-Cola_bottle.jpg"), price: 35
  },
  {
    id: 41, cat: "drinks", rating: 4.7, reviews: 640, kcal: 0, mins: 2,
    name: "Agua Mineral 600 ml", nameEn: "Sparkling Water 600 ml", namePt: "Água com Gás 600 ml",
    desc: "Agua mineral natural con gas.",
    descEn: "Natural sparkling water.",
    descPt: "Água mineral natural com gás.",
    image: WM("Sparkling_water.jpg"), price: 25
  },
  {
    id: 42, cat: "drinks", badge: "nuevo", rating: 4.8, reviews: 305, kcal: 120, mins: 4,
    name: "Limonada de la Casa", nameEn: "House Lemonade", namePt: "Limonada da Casa",
    desc: "Limón fresco, hierbabuena y un toque de jengibre. Hecha al momento.",
    descEn: "Fresh lemon, mint and a hint of ginger. Made to order.",
    descPt: "Limão fresco, hortelã e um toque de gengibre. Feita na hora.",
    image: WM("Lemonade.jpg"), price: 45
  },
  {
    id: 43, cat: "drinks", rating: 4.6, reviews: 280, kcal: 80, mins: 2,
    name: "Té Helado de Durazno", nameEn: "Peach Iced Tea", namePt: "Chá Gelado de Pêssego",
    desc: "Té negro frío con durazno natural, sin exceso de azúcar.",
    descEn: "Cold black tea with natural peach, not too sweet.",
    descPt: "Chá preto gelado com pêssego natural, sem excesso de açúcar.",
    image: WM("Iced_tea.jpg"), price: 39
  },

  /* ============ POSTRES ============ */
  {
    id: 50, cat: "desserts", badge: "popular", rating: 4.9, reviews: 812, kcal: 430, mins: 8,
    name: "Churros con Cajeta", nameEn: "Churros with Cajeta", namePt: "Churros com Doce de Leite",
    desc: "Recién fritos, azúcar y canela, con cajeta para bañar. 6 piezas.",
    descEn: "Freshly fried, sugar & cinnamon, with cajeta dipping caramel. 6 pcs.",
    descPt: "Recém-fritos, açúcar e canela, com doce de leite para molhar. 6 unidades.",
    image: WM("Churros.jpg"), price: 69
  },
  {
    id: 51, cat: "desserts", rating: 4.7, reviews: 490, kcal: 510, mins: 6,
    name: "Volcán de Chocolate", nameEn: "Chocolate Lava Cake", namePt: "Vulcão de Chocolate",
    desc: "Centro líquido de chocolate belga con helado de vainilla. Sale humeante.",
    descEn: "Belgian chocolate molten center with vanilla ice cream. Served warm.",
    descPt: "Centro líquido de chocolate belga com sorvete de baunilha. Servido quente.",
    image: WM("Chocolate_lava_cake.jpg"), price: 89
  },
  {
    id: 52, cat: "desserts", rating: 4.6, reviews: 377, kcal: 470, mins: 5,
    name: "Brownie Nuez", nameEn: "Walnut Brownie", namePt: "Brownie com Nozes",
    desc: "Brownie denso de chocolate 70% con nuez caramelizada.",
    descEn: "Dense 70% chocolate brownie with caramelized walnuts.",
    descPt: "Brownie denso de chocolate 70% com nozes caramelizadas.",
    image: WM("Chocolate_brownie.jpg"), price: 75
  },
  {
    id: 53, cat: "desserts", badge: "nuevo", rating: 4.8, reviews: 264, kcal: 260, mins: 3,
    name: "Gelato Artesanal", nameEn: "Artisan Gelato", namePt: "Gelato Artesanal",
    desc: "Hecho diario: vainilla de Veracruz, chocolate oscuro o fresa.",
    descEn: "Made daily: Veracruz vanilla, dark chocolate or strawberry.",
    descPt: "Feito diariamente: baunilha de Veracruz, chocolate amargo ou morango.",
    image: WM("Ice_cream_cone.jpg"), price: 59,
    groups: [{
      name: "Sabor", nameEn: "Flavor", namePt: "Sabor", type: "radio", required: true,
      choices: [
        { label: "Vainilla", labelEn: "Vanilla", labelPt: "Baunilha", price: 0 },
        { label: "Chocolate", labelEn: "Chocolate", labelPt: "Chocolate", price: 0 },
        { label: "Fresa", labelEn: "Strawberry", labelPt: "Morango", price: 0 }
      ]
    }]
  },
  {
    id: 54, cat: "desserts", rating: 4.9, reviews: 655, kcal: 380, mins: 5,
    name: "Pastel de Tres Leches", nameEn: "Tres Leches Cake", namePt: "Bolo de Três Leites",
    desc: "Esponjoso, bañado en tres leches con crema y canela. Porción generosa.",
    descEn: "Sponge cake soaked in three milks with cream and cinnamon. Generous slice.",
    descPt: "Fofinho, molhado em três leites com creme e canela. Porção generosa.",
    image: WM("Tres_leches_cake.jpg"), price: 65
  },

  /* ============ ARMA TU PIZZA ============ */
  {
    id: 99, cat: "pizzas", badge: "nuevo", rating: 4.8, reviews: 1020, kcal: 820, mins: 18,
    name: "Arma tu Pizza", nameEn: "Build your Own", namePt: "Monte sua Pizza",
    desc: "Tú eres el chef: elige masa, salsa y todos tus ingredientes favoritos.",
    descEn: "You're the chef: pick your dough, sauce and all your favorite toppings.",
    descPt: "Você é o chef: escolha a massa, o molho e todos os seus ingredientes favoritos.",
    grad: ["#FFA723", "#FF6B35"],
    sizes: PIZZA_SIZES,
    groups: [
      {
        name: "Salsa", nameEn: "Sauce", namePt: "Molho", type: "radio", required: true,
        choices: [
          { label: "Tomate de la casa", labelEn: "House tomato", labelPt: "Molho da casa", price: 0 },
          { label: "BBQ ahumada", labelEn: "Smoked BBQ", labelPt: "BBQ defumado", price: 0 },
          { label: "Salsa blanca", labelEn: "White sauce", labelPt: "Molho branco", price: 0 },
          { label: "Pesto de albahaca", labelEn: "Basil pesto", labelPt: "Pesto de manjericão", price: 20 }
        ]
      },
      {
        name: "Ingredientes", nameEn: "Toppings", namePt: "Ingredientes", type: "check", required: false, perUnit: 15,
        choices: [
          { label: "Pepperoni", labelPt: "Pepperoni", price: 15 }, { label: "Jamón", labelEn: "Ham", labelPt: "Presunto", price: 15 },
          { label: "Piña", labelEn: "Pineapple", labelPt: "Abacaxi", price: 15 },
          { label: "Champiñones", labelEn: "Mushrooms", labelPt: "Cogumelos", price: 15 },
          { label: "Pimiento", labelEn: "Peppers", labelPt: "Pimentão", price: 15 },
          { label: "Cebolla morada", labelEn: "Red onion", labelPt: "Cebola roxa", price: 15 },
          { label: "Aceitunas", labelEn: "Olives", labelPt: "Azeitonas", price: 15 },
          { label: "Salchicha italiana", labelEn: "Italian sausage", labelPt: "Linguiça italiana", price: 15 },
          { label: "Tocino", labelEn: "Bacon", labelPt: "Bacon", price: 15 },
          { label: "Jalapeño", labelEn: "Jalapeño", labelPt: "Jalapeño", price: 15 },
          { label: "Elote", labelEn: "Corn", labelPt: "Milho", price: 15 },
          { label: "Queso Oaxaca", labelEn: "Oaxaca cheese", labelPt: "Queijo Oaxaca", price: 20 }
        ]
      }
    ]
  }
];

/* ---------- Promociones (carrusel superior) ---------- */
const PROMOS = [
  { id: "p1", icon: "tag",     title: "Martes y Jueves", titleEn: "Tuesdays & Thursdays", titlePt: "Terças e Quintas", sub: "2×1 en pizzas grandes", subEn: "2×1 on large pizzas", subPt: "2×1 em pizzas grandes", grad: ["#7C5CFF", "#B15CFF"], target: "combos" },
  { id: "p2", icon: "flame",   title: "−15% hoy", titleEn: "−15% today", titlePt: "−15% hoje", sub: "Combo Familiar completo", subEn: "Full Family Combo", subPt: "Combo Família completo", grad: ["#2E9E4F", "#7BC96F"], target: "combos" },
  { id: "p3", icon: "sparkle", title: "Nuevos Premium", titleEn: "New Premium line", titlePt: "Nova linha Premium", sub: "Capricciosa & Quattro Stagioni", subEn: "Capricciosa & Quattro Stagioni", subPt: "Capricciosa & Quattro Stagioni", grad: ["#FF9A3D", "#FF6B35"], target: "premium" },
  { id: "p4", icon: "bolt",    title: "Pickup express", titleEn: "Express pickup", titlePt: "Retirada expressa", sub: "Lista en 15 min o menos", subEn: "Ready in 15 min or less", subPt: "Pronta em 15 min ou menos", grad: ["#0EA5E9", "#38BDF8"], target: "pizzas" },
  { id: "p5", icon: "bolt",    title: "Delivery a domicilio", titleEn: "Home delivery", titlePt: "Entrega a domicílio", sub: "Cupón PIZZA10: −10% en tu primer pedido", subEn: "Coupon PIZZA10: −10% on your first order", subPt: "Cupom PIZZA10: −10% no primeiro pedido", grad: ["#F5A623", "#FF6B35"], target: "pizzas" }
];

/* ---------- Upsells rápidos en el carrito ---------- */
const CART_UPSELL_IDS = [40, 30, 50];

/* ============================================================
   Configuración por defecto del negocio
   El panel de administración la sobrescribe desde Firestore
   (colección `settings`, documento `store`).
   ============================================================ */
const DEFAULT_SETTINGS = {
  storeName: "PizzaGo!",
  whatsapp: "5215512345678",          // código de país + número, sin espacios
  address: "Av. Siempre Viva 742",
  hoursEs: "Lun–Jue 12:00–22:00 · Vie–Dom 12:00–23:00",
  hoursEn: "Mon–Thu 12:00–22:00 · Fri–Sun 12:00–23:00",
  hoursPt: "Seg–Qui 12:00–22:00 · Sex–Dom 12:00–23:00",
  // Pagos
  cashEnabled: true,
  paypalEnabled: true,
  paypalClientId: "sb",               // "sb" = sandbox de PayPal
  stripeEnabled: false,                // activa y pega tu Payment Link
  stripeLink: "",
  mercadoPagoEnabled: false,           // activa y pega tu link de pago
  mercadoPagoLink: "",
  // Agente IA: la demo lo trae activo; en tiendas reales lo controla el dueño.
  ai: {
    enabled: true,
    name: "Luigi",
    persona: "friendly",
    welcome: "¡Ciao! Soy Luigi, tu asistente. Dime qué se te antoja y preparo tu pedido: pizzas, combos, alitas y postres."
  }
};

/* ============================================================
   Sucursales semilla (colección `branches` en Firestore)
   El dueño las administra desde el panel; la tienda las lee
   para el selector de "recoger en". El delivery se activa por
   sucursal con tarifa y pedido mínimo.
   ============================================================ */
const DEFAULT_BRANCHES = [
  {
    id: "centro",
    name: "Sucursal Centro",
    address: "Av. Siempre Viva 742, Centro",
    phone: "5512345678",
    hours: "Lun–Dom 12:00–22:30",
    active: true,
    deliveryEnabled: true,
    deliveryFee: 35,
    deliveryMinOrder: 200
  },
  {
    id: "norte",
    name: "Sucursal Norte",
    address: "Plaza Norte Local 14, Av. Norte 45",
    phone: "5587654321",
    hours: "Lun–Dom 13:00–23:00",
    active: true,
    deliveryEnabled: true,
    deliveryFee: 45,
    deliveryMinOrder: 250
  }
];
