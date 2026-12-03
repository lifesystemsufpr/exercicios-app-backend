-- Um vídeo por gênero de avatar: o participante vê o vídeo do avatar que escolheu.
-- Os exercícios existentes recebem o vídeo atual nas duas versões, para nada ficar sem vídeo;
-- depois o pesquisador substitui pelo vídeo de cada avatar na plataforma web.
ALTER TABLE "exercicio" ADD COLUMN "video_url_feminino" TEXT;
ALTER TABLE "exercicio" ADD COLUMN "video_url_masculino" TEXT;

UPDATE "exercicio"
SET "video_url_feminino" = "video_url",
    "video_url_masculino" = "video_url";

ALTER TABLE "exercicio" ALTER COLUMN "video_url_feminino" SET NOT NULL;
ALTER TABLE "exercicio" ALTER COLUMN "video_url_masculino" SET NOT NULL;

ALTER TABLE "exercicio" DROP COLUMN "video_url";
